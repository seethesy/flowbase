import type { Browser, BrowserContext, Page } from "@playwright/test";
import { test, expect, mockBrowserAuth } from "../auth-fixture";
import { browserDb } from "../database";
import { choose } from "../dropdown";
import { expectNoCrowding } from "../no-crowding";
import { startEditing } from "../live-edit";
import { seedUsers } from "../../../worker/db/seed";
import { createTask } from "../../../worker/records/tasks/tasks";
import { taskInputSchema } from "../../../shared/tasks";

// The app's soft sounds on the real Worker and database. A stand-in
// AudioContext records which sound each recipe started (by its first
// oscillator's pitch or its noise sweep's starting band), so the checks read
// the sounds, not audio. Like a browser's autoplay rule, a new context starts
// suspended until someone has pressed something in the tab.

type Sound = "entrance" | "page" | "pop" | "save" | "delete" | "error" | "message";

async function recordSounds(target: Page | BrowserContext) {
  await target.addInitScript(() => {
    const heard: string[] = [];
    (window as unknown as { heardSounds: string[] }).heardSounds = heard;
    const ACTIVE = "flowbase.test.pressed";
    document.addEventListener("pointerdown", () => sessionStorage.setItem(ACTIVE, "1"), true);
    const tones: Record<number, string> = { 320: "pop", 660: "save", 520: "delete", 160: "error", 500: "message" };
    const bands: Record<number, string> = { 300: "entrance", 3200: "page" };
    const param = (onFirst?: (value: number) => void) => {
      let first = true;
      return {
        value: 0,
        setValueAtTime(value: number) {
          if (first && onFirst) onFirst(value);
          first = false;
        },
        linearRampToValueAtTime() {},
        exponentialRampToValueAtTime() {},
      };
    };
    const node = () => ({ connect() {}, disconnect() {} });
    class RecordingContext {
      currentTime = 0;
      sampleRate = 8000;
      destination = node();
      state: AudioContextState = sessionStorage.getItem(ACTIVE) ? "running" : "suspended";
      async resume() {
        if (sessionStorage.getItem(ACTIVE)) this.state = "running";
      }
      createGain() {
        return { ...node(), gain: param() };
      }
      createOscillator() {
        return { ...node(), type: "sine", frequency: param((value) => { if (tones[value]) heard.push(tones[value]); }), start() {}, stop() {} };
      }
      createBuffer(_channels: number, length: number) {
        const data = new Float32Array(length);
        return { getChannelData: () => data };
      }
      createBufferSource() {
        return { ...node(), buffer: null, start() {}, stop() {} };
      }
      createBiquadFilter() {
        return { ...node(), type: "", Q: param(), frequency: param((value) => { if (bands[value]) heard.push(bands[value]); }) };
      }
    }
    Object.defineProperty(window, "AudioContext", { value: RecordingContext, configurable: true, writable: true });
  });
}

const heard = (page: Page) => page.evaluate(() => [...(window as unknown as { heardSounds: string[] }).heardSounds]);
// Forgets what was heard, once the last press's Pop (played just after its
// handlers) and the drop window after it have passed.
async function forget(page: Page) {
  await page.waitForTimeout(150);
  await page.evaluate(() => { (window as unknown as { heardSounds: string[] }).heardSounds.length = 0; });
}
// Exactly `sounds` were heard, and nothing more turns up a moment later.
async function expectHeard(page: Page, sounds: Sound[]) {
  await expect.poll(() => heard(page)).toEqual(sounds);
  await page.waitForTimeout(400);
  expect(await heard(page)).toEqual(sounds);
}

const admin = seedUsers[0];
const staff = seedUsers.find((user) => user.role === "staff")!;
const seedTask = (title: string) =>
  browserDb((db) => createTask(db, null, taskInputSchema.parse({ title, assigneeIds: [admin.id], managerIds: [admin.id] })));

async function openTasks(page: Page) {
  await page.goto("/#/tasks/all");
  await expect(page.getByRole("heading", { name: "Team tasks" })).toBeVisible();
  return page.getByRole("region", { name: "Tasks" });
}

async function newTask(page: Page, title: string) {
  await page.getByRole("button", { name: "New task" }).first().click();
  const form = page.getByRole("dialog");
  await form.getByLabel("Title").fill(title);
  await choose(form.getByLabel("Type"), { label: "Core team" });
  return form;
}

test.beforeEach(async ({ page }) => {
  await recordSounds(page);
});

test("a filter press plays Pop once; a sidebar link plays only Whisper", async ({ page }) => {
  await openTasks(page);
  await forget(page);
  await page.getByRole("combobox", { name: "Type", exact: true }).click();
  await expectHeard(page, ["pop"]);
  await page.keyboard.press("Escape");

  await forget(page);
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Events" }).first().click();
  await expect(page).toHaveURL(/#\/events/);
  await expectHeard(page, ["page"]);
});

test("creating a task plays only the save sound; a failed save plays only Low thud", async ({ page }) => {
  const tasks = await openTasks(page);
  let form = await newTask(page, "Call the florist");
  await forget(page);
  await form.getByRole("button", { name: "Create task" }).click();
  await expect(page.locator(".app-toast")).toContainText("Call the florist");
  await expect(tasks.getByRole("link", { name: "Call the florist" })).toBeVisible();
  await expectHeard(page, ["save"]);

  await page.route("**/api/tasks", (route) =>
    route.request().method() === "POST"
      ? route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "The server could not save it." }) })
      : route.fallback());
  form = await newTask(page, "Book the band");
  await forget(page);
  await form.getByRole("button", { name: "Create task" }).click();
  await expect(form.getByRole("alert").first()).toBeVisible();
  await expectHeard(page, ["error"]);
});

test("Delete on a row plays only the delete sound and shows the Undo toast", async ({ page }) => {
  // A second task keeps the table (and its Undo toast) on screen.
  await seedTask("Stack chairs");
  await seedTask("Fold napkins");
  const tasks = await openTasks(page);
  const menu = tasks.getByRole("combobox", { name: "More for Stack chairs" });
  await menu.click();
  await expect(page.getByRole("listbox").last()).toBeVisible();
  await forget(page);
  await choose(menu, { label: "Delete" });
  await expect(tasks.getByRole("row", { name: /Stack chairs/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Undo" })).toBeVisible();
  await expectHeard(page, ["delete"]);
});

async function asUser(browser: Browser, userId: string) {
  const context = await browser.newContext();
  await recordSounds(context);
  const page = await context.newPage();
  await mockBrowserAuth(page, { userId });
  return { context, page };
}

test("a new message arriving while the person is on another page plays Bubble", async ({ page, browser }) => {
  const reader = await asUser(browser, staff.id);
  try {
    await reader.page.goto("/#/tasks");
    await expect(reader.page.getByRole("navigation", { name: "Main" })).toBeVisible();
    // Admin writes to them from the Messages page.
    await page.goto("/#/messages");
    await page.getByRole("button", { name: "New message" }).click();
    const dialog = page.getByRole("dialog", { name: "New message" });
    await dialog.getByRole("group", { name: "People" }).getByRole("checkbox", { name: staff.name }).check();
    await dialog.getByRole("button", { name: "Open chat" }).click();
    const composer = page.getByRole("textbox", { name: "Message", exact: true });
    await composer.fill("Can you cover Sunday brunch?");
    await composer.press("Enter");
    await expect(composer).toHaveValue("");
    // Their sidebar badge picks it up (the poll, with no Realtime here), with Bubble.
    await expect(reader.page.locator(".sidebar-badge")).toHaveText("1", { timeout: 20_000 });
    await expect.poll(() => heard(reader.page)).toContain("message");
  } finally {
    await reader.context.close();
  }
});

test("with Sounds turned off nothing plays, and the choice is kept after reloading", async ({ page }) => {
  await openTasks(page);
  await page.getByRole("button", { name: "Open profile menu" }).click();
  const menuSwitch = page.locator(".profile-dropdown").getByRole("switch", { name: "Sounds" });
  await expect(menuSwitch).toBeChecked();
  const saved = page.waitForResponse((response) => response.url().endsWith("/api/auth/sounds") && response.request().method() === "PUT" && response.ok());
  await menuSwitch.click();
  await saved;
  await expect(menuSwitch).not.toBeChecked();

  await page.reload();
  // No tasks yet: the page shows its empty state until the first is created.
  await expect(page.getByRole("heading", { name: "Team tasks" })).toBeVisible();
  const tasks = page.getByRole("region", { name: "Tasks" });
  await forget(page);
  await page.getByRole("combobox", { name: "Type", exact: true }).click();
  await page.keyboard.press("Escape");
  const form = await newTask(page, "Quiet task");
  await form.getByRole("button", { name: "Create task" }).click();
  await expect(tasks.getByRole("link", { name: "Quiet task" })).toBeVisible();
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Events" }).first().click();
  await expect(page).toHaveURL(/#\/events/);
  await page.waitForTimeout(400);
  expect(await heard(page)).toEqual([]);

  // Both switches read Off after the reload; Settings › Sounds turns it back on.
  await page.getByRole("button", { name: "Open profile menu" }).click();
  await expect(page.locator(".profile-dropdown").getByRole("switch", { name: "Sounds" })).not.toBeChecked();
  await page.keyboard.press("Escape");
  await page.goto("/#/settings");
  const card = page.locator("section.panel", { has: page.getByRole("heading", { name: "Sounds" }) });
  const settingSwitch = card.getByRole("switch", { name: "Play sounds" });
  await expect(settingSwitch).not.toBeChecked();
  await settingSwitch.click();
  await expect(settingSwitch).toBeChecked();
});

test("Settings › Sounds fits at 1280×800 with the editor open", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/settings");
  await startEditing(page);
  const card = page.locator("section.panel", { has: page.getByRole("heading", { name: "Sounds" }) });
  await expect(card.getByRole("switch", { name: "Play sounds" })).toBeVisible();
  await expectNoCrowding(card);
});

test.describe("the first-load sound", () => {
  test.use({ playEntrance: true });

  test("refreshing after an earlier press plays Whoosh and note as the dark screen fades; before any press it is skipped", async ({ page }) => {
    await page.goto("/#/tasks");
    await expect(page.locator("#splash")).toHaveCount(0, { timeout: 8000 });
    // No press yet: the browser keeps audio suspended, so it was skipped.
    expect(await heard(page)).not.toContain("entrance");
    await page.getByRole("heading", { level: 1 }).first().click();

    await page.reload();
    await expect.poll(() => heard(page), { timeout: 8000 }).toEqual(["entrance"]);
    await expect(page.locator("#splash")).toHaveCount(0, { timeout: 8000 });
  });

  test("with animations off a refresh plays no first-load sound", async ({ page }) => {
    await page.goto("/#/settings");
    await expect(page.locator("#splash")).toHaveCount(0, { timeout: 8000 });
    const card = page.locator("section.panel", { has: page.getByRole("heading", { name: "Animations", exact: true }) });
    const saved = page.waitForResponse((response) => response.url().endsWith("/api/auth/animations") && response.request().method() === "PUT" && response.ok());
    await card.getByRole("switch", { name: "Show animations" }).click();
    await saved;
    await page.reload();
    await expect(card.getByRole("switch", { name: "Show animations" })).not.toBeChecked();
    await expect(page.locator("#splash")).toHaveCount(0);
    await page.waitForTimeout(400);
    expect(await heard(page)).toEqual([]);
  });
});

import type { Browser, Page } from "@playwright/test";
import { test, expect, mockBrowserAuth } from "../auth-fixture";
import { browserDb } from "../database";
import { choose } from "../dropdown";
import { expectHeard, forget, heard, recordSounds, setSounds } from "../sounds";
import { clients } from "../../../worker/db/schema";
import { seedUsers } from "../../../worker/db/seed";
import { createTask } from "../../../worker/records/tasks/tasks";
import { taskInputSchema } from "../../../shared/tasks";

// The app's soft sounds on the real Worker and database, heard through a
// stand-in AudioContext (../sounds.ts) that blocks sound until a press, like
// most browsers. Sound effects are off to start, so the specs of them turn them
// on for the Admin first. The first-load sound has its own switch, on to start.

const admin = seedUsers[0];
const staff = seedUsers.find((user) => user.role === "staff")!;
const seedTask = (title: string) =>
  browserDb((db) => createTask(db, null, taskInputSchema.parse({ title, assigneeIds: [admin.id], managerIds: [admin.id] })));

async function openTasks(page: Page) {
  await page.goto("/#/tasks/all");
  await expect(page.getByRole("heading", { name: "Team Tasks" })).toBeVisible();
  return page.getByRole("region", { name: "Tasks" });
}

async function newTask(page: Page, title: string) {
  await page.getByRole("button", { name: "New Task" }).first().click();
  const form = page.getByRole("dialog");
  await form.getByLabel("Title").fill(title);
  await choose(form.getByLabel("Type"), { label: "Core Team" });
  return form;
}

test.beforeEach(async ({ page }) => {
  await recordSounds(page);
  await setSounds(admin, { soundEffects: true });
});

test("a filter press plays Pop once, by mouse or keyboard; a sidebar link plays only Low whisper", async ({ page }) => {
  await openTasks(page);
  await forget(page);
  await page.getByRole("combobox", { name: "Type", exact: true }).click();
  await expectHeard(page, ["pop"]);
  await page.keyboard.press("Escape");
  await forget(page);
  await page.getByRole("combobox", { name: "Type", exact: true }).press("Enter");
  await expectHeard(page, ["pop"]);
  await page.keyboard.press("Escape");

  await forget(page);
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Events" }).first().click();
  await expect(page).toHaveURL(/#\/events/);
  await expectHeard(page, ["page"]);
});

test("Export CSV, New Lead, Invite User, Add Design and the button that closes their form each play one Pop", async ({ page }) => {
  // A client to export: an empty list has no table.
  await browserDb((db) => db.insert(clients).values({ name: "Synthetic Gala", kind: "organization" }));
  for (const { path, name, close } of [
    { path: "/sales/network", name: "Export CSV", close: null },
    { path: "/leads", name: "New Lead", close: "Cancel" },
    { path: "/company-settings/staff", name: "Invite User", close: "Close" },
    { path: "/marketing/overview", name: "Add Design", close: "Cancel" },
  ]) {
    await page.goto(`/#${path}`);
    const button = page.getByRole("button", { name, exact: true }).first();
    await expect(button).toBeEnabled();
    await forget(page);
    await button.click();
    await expectHeard(page, ["pop"]);
    if (!close) continue;
    const form = page.getByRole("dialog");
    await forget(page);
    // The footer's, after the ✕ in the head.
    await form.getByRole("button", { name: close, exact: true }).last().click();
    await expect(form).toHaveCount(0);
    await expectHeard(page, ["pop"]);
  }
});

test("a link drawn as a button plays Pop, then the page change", async ({ page }) => {
  await page.goto("/#/documents/templates");
  const link = page.getByRole("link", { name: "Template Builder in Company Settings" });
  await expect(link).toBeVisible();
  await forget(page);
  await link.click();
  await expect(page).toHaveURL(/#\/company-settings\/company\?tab=templates$/);
  await expectHeard(page, ["pop", "page"]);
});

test("creating a task plays only the save sound; a failed save plays only Low thud", async ({ page }) => {
  const tasks = await openTasks(page);
  let form = await newTask(page, "Call the florist");
  await forget(page);
  await form.getByRole("button", { name: "Create Task" }).click();
  await expect(page.locator(".app-toast")).toContainText("Call the florist");
  await expect(tasks.getByRole("link", { name: "Call the florist" })).toBeVisible();
  await expectHeard(page, ["save"]);

  await page.route("**/api/tasks", (route) =>
    route.request().method() === "POST"
      ? route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "The server could not save it." }) })
      : route.fallback());
  form = await newTask(page, "Book the band");
  await forget(page);
  await form.getByRole("button", { name: "Create Task" }).click();
  await expect(form.getByRole("alert").first()).toBeVisible();
  await expectHeard(page, ["error"]);
});

test("Delete on a row plays only the delete sound and shows the Undo toast", async ({ page }) => {
  // A second task keeps the table (and its Undo toast) on screen.
  await seedTask("Stack chairs");
  await seedTask("Fold napkins");
  const tasks = await openTasks(page);
  const remove = tasks.getByRole("button", { name: "Delete Stack chairs" });
  await expect(remove).toBeVisible();
  await forget(page);
  await remove.click();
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

const badge = (page: Page) => page.locator(".sidebar-badge");
const soundSwitch = (page: Page, name: string) => page.locator("#record-panel").getByRole("switch", { name });
const savedSounds = (page: Page) => page.waitForResponse((response) =>
  response.url().endsWith("/api/auth/sounds") && response.request().method() === "PUT" && response.ok());

// The reader keeps what everyone starts with: first-load and message sounds.
test("a new message plays Bubble with Message sounds on, and is silent with only Sound effects on", async ({ page, browser }) => {
  const reader = await asUser(browser, staff.id);
  const theirs = reader.page;
  try {
    await theirs.goto("/#/tasks");
    await expect(theirs.getByRole("navigation", { name: "Main" })).toBeVisible();
    // The first press lets the browser play, so the first-load sound that waited
    // for it does; presses and page changes are silent.
    await theirs.getByRole("navigation", { name: "Settings and Help" }).getByRole("link", { name: "Settings" }).click();
    await expect(theirs).not.toHaveURL(/#\/tasks$/);
    await expect(soundSwitch(theirs, "Sound Effects")).not.toBeChecked();
    await expect(soundSwitch(theirs, "First-Load Sound")).toBeChecked();
    await expect(soundSwitch(theirs, "Message Sounds")).toBeChecked();
    await expectHeard(theirs, ["entrance"]);
    await forget(theirs);

    // Admin writes to them from the Messages page.
    await page.goto("/#/messages");
    await page.getByRole("button", { name: "New Message" }).click();
    const dialog = page.getByRole("dialog", { name: "New Message" });
    await dialog.getByRole("group", { name: "People" }).getByRole("checkbox", { name: staff.name }).check();
    await dialog.getByRole("button", { name: "Open Chat" }).click();
    const composer = page.getByRole("textbox", { name: "Message", exact: true });
    const send = async (text: string) => {
      await composer.fill(text);
      await composer.press("Enter");
      await expect(composer).toHaveValue("");
    };
    await send("Can you cover Sunday brunch?");
    // Their sidebar badge picks it up (the poll, with no Realtime here), with Bubble.
    await expect(badge(theirs)).toHaveText("1", { timeout: 20_000 });
    await expect.poll(() => heard(theirs)).toContain("message");
    expect((await heard(theirs)).filter((sound) => sound !== "message")).toEqual([]);

    // The other way round: presses sound, the next message doesn't.
    for (const name of ["Message Sounds", "Sound Effects"]) {
      const saved = savedSounds(theirs);
      await soundSwitch(theirs, name).click();
      await saved;
    }
    await forget(theirs);
    await send("Doors open at ten.");
    await expect(badge(theirs)).toHaveText("2", { timeout: 20_000 });
    await expectHeard(theirs, []);
    await theirs.getByRole("button", { name: "Open Profile Menu" }).click();
    await expectHeard(theirs, ["pop"]);
  } finally {
    await reader.context.close();
  }
});

test("each switch on Settings plays its own sound when turned on, and keeps its choice", async ({ page }) => {
  await setSounds(admin, { soundEffects: false, firstLoadSound: false, messageSounds: false });
  await page.goto("/#/settings");
  await expect(soundSwitch(page, "Sound Effects")).not.toBeChecked();
  await expect(soundSwitch(page, "Message Sounds")).not.toBeChecked();
  // The first press lets the browser play.
  await page.getByRole("heading", { name: "Settings", level: 1 }).click();
  await forget(page);
  let saved = savedSounds(page);
  await soundSwitch(page, "Sound Effects").click();
  await saved;
  await expect(soundSwitch(page, "Sound Effects")).toBeChecked();
  await expect(soundSwitch(page, "Message Sounds")).not.toBeChecked();
  await expectHeard(page, ["pop"]);
  await forget(page);
  saved = savedSounds(page);
  await soundSwitch(page, "Message Sounds").click();
  await saved;
  await expect(soundSwitch(page, "Message Sounds")).toBeChecked();
  await expectHeard(page, ["message"]);
  await forget(page);
  saved = savedSounds(page);
  await soundSwitch(page, "First-Load Sound").click();
  await saved;
  await expect(soundSwitch(page, "First-Load Sound")).toBeChecked();
  await expectHeard(page, ["entrance"]);

  saved = savedSounds(page);
  await soundSwitch(page, "Sound Effects").click();
  await saved;
  await page.reload();
  await expect(soundSwitch(page, "Message Sounds")).toBeChecked();
  await expect(soundSwitch(page, "First-Load Sound")).toBeChecked();
  await expect(soundSwitch(page, "Sound Effects")).not.toBeChecked();
});

test("a failed save switches it back and says so", async ({ page }) => {
  await page.goto("/#/settings");
  await page.route("**/api/auth/sounds", (route) =>
    route.request().method() === "PUT"
      ? route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "The server could not save it." }) })
      : route.fallback());
  await expect(soundSwitch(page, "Message Sounds")).toBeChecked();
  await soundSwitch(page, "Message Sounds").click();
  await expect(page.locator("#record-panel").getByRole("alert")).toBeVisible();
  await expect(soundSwitch(page, "Message Sounds")).toBeChecked();
});

test.describe("the first-load sound", () => {
  test.use({ playEntrance: true });

  test("where the browser blocks sound until a press, nothing plays on load and the first press plays only the first-load sound, once", async ({ page }) => {
    await page.goto("/#/tasks/all");
    await expect(page.locator("#splash")).toHaveCount(0, { timeout: 8000 });
    expect(await heard(page)).toEqual([]);
    const type = page.getByRole("combobox", { name: "Type", exact: true });
    // Without it this press would play its Pop.
    await type.click();
    await expectHeard(page, ["entrance"]);
    await page.keyboard.press("Escape");
    await forget(page);
    await type.click();
    await expectHeard(page, ["pop"]);
  });
});

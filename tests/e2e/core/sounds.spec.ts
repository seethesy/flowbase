import type { Browser, Page } from "@playwright/test";
import { test, expect, mockBrowserAuth } from "../auth-fixture";
import { browserDb } from "../database";
import { choose } from "../dropdown";
import { expectNoCrowding } from "../no-crowding";
import { startEditing } from "../live-edit";
import { expectHeard, forget, heard, recordSounds, setSounds } from "../sounds";
import { clients } from "../../../worker/db/schema";
import { seedUsers } from "../../../worker/db/seed";
import { createTask } from "../../../worker/records/tasks/tasks";
import { taskInputSchema } from "../../../shared/tasks";

// The app's soft sounds on the real Worker and database, heard through a
// stand-in AudioContext (../sounds.ts) that blocks sound until a press, like
// most browsers. Sound effects are off to start, so the specs of them turn them
// on for the Admin first.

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

test("Export CSV, New lead, Invite staff, Add design and the button that closes their form each play one Pop", async ({ page }) => {
  // A client to export: an empty list has no table.
  await browserDb((db) => db.insert(clients).values({ name: "Synthetic Gala", kind: "organization" }));
  for (const { path, name, close } of [
    { path: "/sales/network", name: "Export CSV", close: null },
    { path: "/leads", name: "New lead", close: "Cancel" },
    { path: "/staff", name: "Invite staff", close: "Close" },
    { path: "/marketing/overview", name: "Add design", close: "Cancel" },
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
  const link = page.getByRole("link", { name: "Template builder in Settings" });
  await expect(link).toBeVisible();
  await forget(page);
  await link.click();
  await expect(page).toHaveURL(/#\/settings\?view=templates$/);
  await expectHeard(page, ["pop", "page"]);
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

const badge = (page: Page) => page.locator(".sidebar-badge");
const profileSwitch = (page: Page, name: string) => page.locator(".profile-dropdown").getByRole("switch", { name });
const savedSounds = (page: Page) => page.waitForResponse((response) =>
  response.url().endsWith("/api/auth/sounds") && response.request().method() === "PUT" && response.ok());

// The reader keeps what everyone starts with: message sounds only.
test("a new message plays Bubble with Message sounds on, and is silent with only Sound effects on", async ({ page, browser }) => {
  const reader = await asUser(browser, staff.id);
  const theirs = reader.page;
  try {
    await theirs.goto("/#/tasks");
    await expect(theirs.getByRole("navigation", { name: "Main" })).toBeVisible();
    // Presses and page changes are silent; the first press lets the browser play.
    await theirs.getByRole("button", { name: "Open profile menu" }).click();
    await expect(profileSwitch(theirs, "Sound effects")).not.toBeChecked();
    await expect(profileSwitch(theirs, "Message sounds")).toBeChecked();
    await theirs.keyboard.press("Escape");
    await theirs.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Staffing" }).click();
    await expect(theirs).not.toHaveURL(/#\/tasks$/);
    await expectHeard(theirs, []);

    // Admin writes to them from the Messages page.
    await page.goto("/#/messages");
    await page.getByRole("button", { name: "New message" }).click();
    const dialog = page.getByRole("dialog", { name: "New message" });
    await dialog.getByRole("group", { name: "People" }).getByRole("checkbox", { name: staff.name }).check();
    await dialog.getByRole("button", { name: "Open chat" }).click();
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
    await theirs.getByRole("button", { name: "Open profile menu" }).click();
    for (const name of ["Message sounds", "Sound effects"]) {
      const saved = savedSounds(theirs);
      await profileSwitch(theirs, name).click();
      await saved;
    }
    await theirs.keyboard.press("Escape");
    await forget(theirs);
    await send("Doors open at ten.");
    await expect(badge(theirs)).toHaveText("2", { timeout: 20_000 });
    await expectHeard(theirs, []);
    await theirs.getByRole("button", { name: "Open profile menu" }).click();
    await expectHeard(theirs, ["pop"]);
  } finally {
    await reader.context.close();
  }
});

test("each switch plays its own sound when turned on, and the profile menu and My settings follow each other", async ({ page }) => {
  await setSounds(admin, { soundEffects: false, messageSounds: false });
  await page.goto("/#/settings?view=notifications");
  const card = page.locator("section.panel", { has: page.getByRole("heading", { name: "Sounds" }) });
  const setting = (name: string) => card.getByRole("switch", { name });
  await expect(setting("Message sounds")).not.toBeChecked();
  await page.getByRole("button", { name: "Open profile menu" }).click();
  await expect(profileSwitch(page, "Sound effects")).not.toBeChecked();

  // The menu's switches change the card's, which stays on screen behind it.
  await forget(page);
  let saved = savedSounds(page);
  await profileSwitch(page, "Sound effects").click();
  await saved;
  await expect(setting("Sound effects")).toBeChecked();
  await expect(setting("Message sounds")).not.toBeChecked();
  await expectHeard(page, ["pop"]);
  await forget(page);
  saved = savedSounds(page);
  await profileSwitch(page, "Message sounds").click();
  await saved;
  await expect(setting("Message sounds")).toBeChecked();
  await expectHeard(page, ["message"]);
  await page.keyboard.press("Escape");

  // And the card's change the menu's, kept after reloading.
  saved = savedSounds(page);
  await setting("Sound effects").click();
  await saved;
  await page.getByRole("button", { name: "Open profile menu" }).click();
  await expect(profileSwitch(page, "Sound effects")).not.toBeChecked();
  await page.reload();
  await expect(setting("Message sounds")).toBeChecked();
  await expect(setting("Sound effects")).not.toBeChecked();
});

test("a failed save switches it back and says so, in the profile menu too", async ({ page }) => {
  await openTasks(page);
  await page.route("**/api/auth/sounds", (route) =>
    route.request().method() === "PUT"
      ? route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "The server could not save it." }) })
      : route.fallback());
  await page.getByRole("button", { name: "Open profile menu" }).click();
  await expect(profileSwitch(page, "Message sounds")).toBeChecked();
  await profileSwitch(page, "Message sounds").click();
  await expect(page.locator(".profile-dropdown").getByRole("alert")).toBeVisible();
  await expect(profileSwitch(page, "Message sounds")).toBeChecked();
});

test("My settings › Sounds and the profile menu fit at 1280×800", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/settings?view=notifications");
  await page.getByRole("button", { name: "Open profile menu" }).click();
  await expect(profileSwitch(page, "Message sounds")).toBeVisible();
  await expectNoCrowding(page.locator(".profile-dropdown"));
  await page.keyboard.press("Escape");

  await startEditing(page);
  const card = page.locator("section.panel", { has: page.getByRole("heading", { name: "Sounds" }) });
  await expect(card.getByRole("switch", { name: "Sound effects" })).toBeVisible();
  await expect(card.getByRole("switch", { name: "Message sounds" })).toBeVisible();
  await expectNoCrowding(card);
});

test.describe("the first-load sound", () => {
  test.use({ playEntrance: true });

  test("where the browser blocks sound until a press, nothing plays on load and the first press plays only its Pop", async ({ page }) => {
    // The reload has the switch remembered in this browser, so only the
    // browser's rule keeps it silent.
    await page.goto("/#/tasks/all");
    await expect(page.locator("#splash")).toHaveCount(0, { timeout: 8000 });
    await page.reload();
    await expect(page.locator("#splash")).toHaveCount(0, { timeout: 8000 });
    expect(await heard(page)).toEqual([]);
    await page.getByRole("combobox", { name: "Type", exact: true }).click();
    await expectHeard(page, ["pop"]);
  });
});

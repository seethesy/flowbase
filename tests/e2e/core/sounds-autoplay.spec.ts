import type { Page } from "@playwright/test";
import { databaseTest, test, expect, mockBrowserAuth, signInForNextLoad } from "../auth-fixture";
import { caughtUp } from "../settled";
import { seedUsers } from "../../../worker/db/seed";
import { heard, recordRealSounds, setSounds } from "../sounds";

// The first-load sound in a browser that allows sound with no press: Chromium's
// own AudioContext, started with its autoplay rule off. sounds.spec.ts has the
// browser that blocks it.
const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE;
test.use({
  playEntrance: true,
  launchOptions: { args: ["--autoplay-policy=no-user-gesture-required"], ...(executablePath ? { executablePath } : {}) },
});

const splashGone = (page: Page) => expect(page.locator("#splash")).toHaveCount(0, { timeout: 8000 });

test("with Sound Effects off, every full load plays the first-load sound once, with the animation, and page changes don't", async ({ page }) => {
  await recordRealSounds(page);
  await setSounds(seedUsers[0], { soundEffects: false });
  // The switch is on for someone who never touched it.
  await page.goto("/#/tasks");
  await expect.poll(() => heard(page), { timeout: 8000 }).toEqual(["entrance"]);
  await splashGone(page);
  await page.reload();
  await expect.poll(() => heard(page), { timeout: 8000 }).toEqual(["entrance"]);
  // It plays as the dark screen fades, not after it.
  await expect(page.locator("#splash")).toHaveCount(1);
  await splashGone(page);
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Events" }).first().click();
  await expect(page).toHaveURL(/#\/events/);
  await caughtUp(page);
  expect(await heard(page)).toEqual(["entrance"]);
});

test("with First-Load Sound off it never plays, on the first visit of a browser either, and a press keeps its own sound", async ({ page }) => {
  await recordRealSounds(page);
  await setSounds(seedUsers[0], { soundEffects: true, firstLoadSound: false });
  await page.goto("/#/tasks/all");
  await splashGone(page);
  expect(await heard(page)).toEqual([]);
  await page.reload();
  await splashGone(page);
  expect(await heard(page)).toEqual([]);
  await page.getByRole("combobox", { name: "Type", exact: true }).click();
  await expect.poll(() => heard(page)).toEqual(["pop"]);
});

test("with animations off a refresh plays no first-load sound", async ({ page }) => {
  await recordRealSounds(page);
  await page.goto("/#/settings");
  await splashGone(page);
  const animations = page.locator("#record-panel").getByRole("switch", { name: "Animations" });
  const saved = page.waitForResponse((response) => response.url().endsWith("/api/auth/animations") && response.request().method() === "PUT" && response.ok());
  await animations.click();
  await saved;
  await page.reload();
  await expect(animations).not.toBeChecked();
  await expect(page.locator("#splash")).toHaveCount(0);
  await caughtUp(page);
  expect(await heard(page)).toEqual([]);
});

databaseTest("the sign-in page plays it and the first page after it doesn't; the next refresh does", async ({ page }) => {
  await recordRealSounds(page);
  await mockBrowserAuth(page, { signedIn: false });
  await page.goto("/#/tasks");
  await expect(page.getByRole("button", { name: "Continue with Google" })).toBeVisible();
  await expect.poll(() => heard(page), { timeout: 8000 }).toEqual(["entrance"]);
  await splashGone(page);
  await signInForNextLoad(page, seedUsers[0].id);
  await page.reload();
  await expect(page.getByRole("heading", { name: "Tasks", level: 1 })).toBeVisible();
  await splashGone(page);
  expect(await heard(page)).toEqual([]);
  await page.reload();
  await expect.poll(() => heard(page), { timeout: 8000 }).toEqual(["entrance"]);
});

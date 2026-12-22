import { test, expect } from "../auth-fixture";
import { seedUsers } from "../../../worker/db/seed";
import { heard, recordRealSounds, setSounds } from "../sounds";

// The first-load sound in a browser that allows sound with no press: Chromium's
// own AudioContext, started with its autoplay rule off.
const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE;
test.use({
  playEntrance: true,
  launchOptions: { args: ["--autoplay-policy=no-user-gesture-required"], ...(executablePath ? { executablePath } : {}) },
});

test("a refresh plays the first-load sound once, with the animation", async ({ page }) => {
  await recordRealSounds(page);
  await setSounds(seedUsers[0], { soundEffects: true });
  // The first visit saves the switch in this browser.
  await page.goto("/#/tasks");
  await expect(page.locator("#splash")).toHaveCount(0, { timeout: 8000 });
  await page.reload();
  await expect.poll(() => heard(page), { timeout: 8000 }).toEqual(["entrance"]);
  // It plays as the dark screen fades, not after it.
  await expect(page.locator("#splash")).toHaveCount(1);
  await expect(page.locator("#splash")).toHaveCount(0, { timeout: 8000 });
  await page.waitForTimeout(400);
  expect(await heard(page)).toEqual(["entrance"]);
});

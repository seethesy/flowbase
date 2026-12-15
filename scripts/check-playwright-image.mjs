// The e2e shards run in the official Playwright image instead of
// installing browsers. This fails the job with a clear message when the image
// in .github/workflows/ci.yml and the locked @playwright/test have drifted
// apart (the browsers Playwright needs are then missing from the image).
// tests/core/playwright-image.test.ts catches the same drift before CI runs.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const root = process.env.PLAYWRIGHT_BROWSERS_PATH;
const { version } = JSON.parse(readFileSync("node_modules/@playwright/test/package.json", "utf8"));
const { browsers } = JSON.parse(readFileSync("node_modules/playwright-core/browsers.json", "utf8"));
// CI runs the `desktop` (Chromium) and `webkit-offline` projects.
const needed = ["chromium", "chromium-headless-shell", "webkit"];
const missing = browsers
  .filter((browser) => needed.includes(browser.name))
  .map((browser) => `${browser.name.replace(/-/g, "_")}-${browser.revision}`)
  .filter((folder) => !root || !existsSync(join(root, folder)));

if (missing.length) {
  console.error(
    `::error::The Playwright container image doesn't match @playwright/test ${version}: ` +
      `missing ${missing.join(", ")} in ${root ?? "(PLAYWRIGHT_BROWSERS_PATH unset)"}. ` +
      `Set the e2e job's image to mcr.microsoft.com/playwright:v${version}-noble in .github/workflows/ci.yml.`,
  );
  process.exit(1);
}
console.log(`Playwright image browsers match @playwright/test ${version}.`);

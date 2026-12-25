// The container image CI's browser jobs run in. The official Playwright image
// carries the browsers of exactly one Playwright version, so its tag is the
// version of @playwright/test that package-lock.json installs. An update of
// Playwright changes package.json and the lockfile, and the image follows.
//
// CLI (CI's `changes` job): prints `playwright_image=` for $GITHUB_OUTPUT and
// names the image in the job summary. Fails when the version can't be read, so
// the run stops there and not later in every browser job.
import { appendFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const LOCKFILE = "package-lock.json";
const PACKAGE = "node_modules/@playwright/test";

export function playwrightImage(root = ".") {
  let version;
  let reason = `"${PACKAGE}" has no version there`;
  try {
    version = JSON.parse(readFileSync(join(root, LOCKFILE), "utf8")).packages?.[PACKAGE]?.version;
  } catch (error) {
    reason = error.message;
  }
  if (!/^\d+\.\d+\.\d+(?:-[\w.]+)?$/.test(version ?? ""))
    throw new Error(`Can't read the version of @playwright/test from ${LOCKFILE}, which names the browser jobs' container image: ${version ? `"${version}" is not a version` : reason}.`);
  return `mcr.microsoft.com/playwright:v${version}-noble`;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  try {
    const image = playwrightImage();
    console.log(`playwright_image=${image}`);
    console.error(`Browser jobs run in ${image}.`);
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `\nBrowser jobs run in \`${image}\`.\n`);
  } catch (error) {
    console.error(`::error file=${LOCKFILE}::${error.message.replace(/\s*\n\s*/g, " ")}`);
    process.exit(1);
  }
}

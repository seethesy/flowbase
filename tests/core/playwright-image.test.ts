import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// The e2e shards run in the official Playwright image, which carries
// the browsers for exactly one Playwright version. Keep the image, the
// package.json pin and the lockfile on the same version.
describe("Playwright CI image", () => {
  const workflow = readFileSync(".github/workflows/ci.yml", "utf8");
  const images = [...workflow.matchAll(/mcr\.microsoft\.com\/playwright:v([\d.]+)-/g)].map((match) => match[1]);
  const lock = JSON.parse(readFileSync("package-lock.json", "utf8"));
  const pkg = JSON.parse(readFileSync("package.json", "utf8"));
  const locked: string = lock.packages["node_modules/@playwright/test"].version;

  it("matches the locked @playwright/test, which package.json pins exactly", () => {
    expect(images.length).toBeGreaterThan(0);
    for (const image of images) expect(image, `Set the e2e image to mcr.microsoft.com/playwright:v${locked}-noble`).toBe(locked);
    expect(pkg.devDependencies["@playwright/test"]).toBe(locked);
    expect(lock.packages["node_modules/playwright-core"].version).toBe(locked);
  });
});

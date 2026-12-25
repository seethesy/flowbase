import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { playwrightImage } from "../../scripts/playwright-image.mjs";

// CI's browser jobs run in the official Playwright image of the version the
// lockfile installs, so an update of Playwright needs no edit of a workflow.
describe("Playwright CI image", () => {
  const root = mkdtempSync(join(tmpdir(), "playwright-image-"));
  afterAll(() => rmSync(root, { recursive: true, force: true }));
  const lockfile = (text: string) => writeFileSync(join(root, "package-lock.json"), text);

  it("takes its version from the lockfile", () => {
    lockfile(JSON.stringify({ packages: { "node_modules/@playwright/test": { version: "9.8.7" } } }));
    expect(playwrightImage(root)).toBe("mcr.microsoft.com/playwright:v9.8.7-noble");
    const installed = JSON.parse(readFileSync("node_modules/@playwright/test/package.json", "utf8")).version;
    expect(playwrightImage()).toBe(`mcr.microsoft.com/playwright:v${installed}-noble`);
  });

  it("names the lockfile when the version is missing or unreadable", () => {
    for (const text of [JSON.stringify({ packages: {} }), JSON.stringify({ packages: { "node_modules/@playwright/test": { version: "latest" } } }), "<<<<<<<"]) {
      lockfile(text);
      expect(() => playwrightImage(root), text).toThrow(/@playwright\/test from package-lock\.json/);
    }
  });

  it("is written in no workflow", () => {
    for (const file of readdirSync(".github/workflows"))
      expect(readFileSync(join(".github/workflows", file), "utf8"), file).not.toMatch(/playwright[^\n]*\d+\.\d+/i);
  });
});

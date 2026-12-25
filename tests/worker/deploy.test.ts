import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
const scripts: Record<string, string> = JSON.parse(read("package.json")).scripts;
// wrangler.jsonc allows full-line comments and trailing commas.
const wrangler = JSON.parse(
  read("wrangler.jsonc")
    .replace(/^\s*\/\/.*$/gm, "")
    .replace(/,(\s*[}\]])/g, "$1"),
);
const steps = (script: string) => script.split("&&").map((step) => step.trim());

describe("production deploy", () => {
  it("builds, tests, migrates, deploys, then verifies, stopping at the first failing step", () => {
    expect(steps(scripts.deploy)).toEqual([
      "npm run build",
      "npm test",
      "npm run test:worker",
      "npm run deploy:migrate",
      "wrangler deploy --env production",
      "npm run deploy:verify",
    ]);
  });

  it("runs both unit test suites before touching the database", () => {
    const order = steps(scripts.deploy);
    const migrate = order.indexOf("npm run deploy:migrate");
    expect(order.indexOf("npm test")).toBeGreaterThanOrEqual(0);
    expect(order.indexOf("npm test")).toBeLessThan(migrate);
    expect(order.indexOf("npm run test:worker")).toBeGreaterThanOrEqual(0);
    expect(order.indexOf("npm run test:worker")).toBeLessThan(migrate);
  });

  it("checks production health after the Worker is uploaded", () => {
    expect(scripts["deploy:verify"]).toBe("node scripts/check-health.mjs");
    const order = steps(scripts.deploy);
    expect(order.indexOf("npm run deploy:verify")).toBe(
      order.indexOf("wrangler deploy --env production") + 1,
    );
  });

  it("refuses to migrate without an explicit DATABASE_URL", () => {
    expect(steps(scripts["deploy:migrate"])).toEqual([
      "node scripts/require-env.mjs DATABASE_URL",
      "drizzle-kit migrate",
    ]);
  });

  it("deploys the flowbase Worker with the production database", () => {
    expect(wrangler.env.production.name).toBe("flowbase");
    expect(wrangler.env.production.hyperdrive).toEqual([
      { binding: "HYPERDRIVE", id: "d6486e8ab1314d8ca1dbf5addf1036d0" },
    ]);
  });

  // acecrm.cloud and www are custom domains, the workers.dev address
  // stays on (webhooks), and the Worker sees page requests so it can redirect them.
  it("serves acecrm.cloud and www as custom domains and keeps workers.dev", () => {
    expect(wrangler.env.production.routes).toEqual([
      { pattern: "acecrm.cloud", custom_domain: true },
      { pattern: "www.acecrm.cloud", custom_domain: true },
    ]);
    expect(wrangler.env.production.workers_dev).toBe(true);
    expect(wrangler.assets.run_worker_first).toBe(true);
    expect(wrangler.observability.logs.invocation_logs).toBe(false);
  });

  // CI runs the full suite on a push to `main`; production
  // moves only when the Release workflow fast-forwards the `production` branch,
  // which Workers Builds deploys. Actions itself never deploys production.
  it("is never deployed by GitHub Actions", () => {
    for (const file of [".github/workflows/ci.yml", ".github/workflows/release.yml"]) {
      const text = read(file);
      expect(text).not.toMatch(/--env production|npm run deploy|wrangler (deploy|versions)/);
    }
  });

  it("moves production only from the Release workflow, never on every green main", () => {
    const ci = read(".github/workflows/ci.yml");
    expect(ci).not.toMatch(/^ {2}promote:/m);
    expect(ci).not.toMatch(/heads\/production/);
    const release = read(".github/workflows/release.yml");
    expect(release).toMatch(/workflow_dispatch:/);
    expect(release).toMatch(/options: \[patch, minor, major\]/);
    // It checks main's full run, then the release commit's own full run, before
    // any branch moves; every move is a fast-forward.
    const checked = release.indexOf("Check main's latest commit passed the full suite");
    const ownRun = release.indexOf("Run the full suite on the release commit");
    const moved = release.indexOf("git/refs/heads/production");
    expect(checked).toBeGreaterThan(0);
    expect(ownRun).toBeGreaterThan(checked);
    expect(moved).toBeGreaterThan(ownRun);
    expect([...release.matchAll(/-X PATCH [^\n]*/g)].every((match) => match[0].includes("force=false"))).toBe(true);
  });
});

// A merge to main runs the full suite and deploys nowhere: CI holds no secret, no
// environment, and nothing after the suite but the notice about main.
describe("a merge to main", () => {
  const ci = read(".github/workflows/ci.yml");

  it("has no deploy job, environment or secret in CI", () => {
    expect(ci).not.toMatch(/secrets\./);
    expect(ci).not.toMatch(/^ {4}environment:/m);
    expect(ci).not.toMatch(/^ {2}[\w-]*deploy[\w-]*:/m);
    expect(ci).not.toMatch(/deploy:migrate|check-health/);
  });

  it("still reports every run on main, red or green, in the notice", () => {
    const job = ci.slice(ci.indexOf("  notice:"));
    expect(job).toContain("needs: [ci-ok, static]");
    expect(job).toContain("if: always() && (github.ref == 'refs/heads/main' || startsWith(github.ref, 'refs/heads/release/v'))");
    expect(job).toContain("run: node scripts/ci-notice.mjs");
  });

  it("gives a run started by hand no input that could leave tests out", () => {
    const inputs = ci.slice(ci.indexOf("  workflow_dispatch:"), ci.indexOf("\nconcurrency:")).match(/^ {6}\w+:$/gm) ?? [];
    expect(inputs.map((line) => line.trim())).toEqual(["e2e_workers:"]);
  });
});

describe("the Release's backup check", () => {
  const release = read(".github/workflows/release.yml");
  const step = "node scripts/check-backup-age.mjs";

  it("runs before anything is stamped, committed or moved", () => {
    expect(release).toContain(step);
    const steps = release.slice(release.indexOf("    steps:"));
    for (const later of ["node scripts/release.mjs", "git commit", "git push", "-X POST", "-X PATCH"])
      expect(steps.indexOf(later), later).toBeGreaterThan(steps.indexOf(step));
  });

  it("can't be skipped: no condition, no ignored failure and no input for it", () => {
    const from = release.indexOf("- name: Check the database backup");
    const block = release.slice(from, release.indexOf(step) + step.length);
    expect(block).not.toMatch(/\bif:|continue-on-error|inputs\./);
    const inputs = release.slice(release.indexOf("    inputs:"), release.indexOf("permissions:"));
    expect(inputs.match(/^ {6}\w+:/gm)).toEqual(["      bump:"]);
    expect([...release.matchAll(/secrets\.(\w+)/g)].map((match) => match[1])).toEqual(["OPS_ACTIONS_READ_TOKEN"]);
  });
});

describe("non-production branches", () => {
  it("have no preview deploy script", () => {
    expect(scripts["deploy:preview"]).toBeUndefined();
    expect(Object.values(scripts).join("\n")).not.toContain("wrangler versions upload");
  });

  it("have no environment of their own: production is the only one", () => {
    expect(Object.keys(wrangler.env).sort()).toEqual(["production"]);
  });
});

describe("require-env script", () => {
  const run = (env: Record<string, string>) =>
    spawnSync(process.execPath, ["scripts/require-env.mjs", "DATABASE_URL"], {
      cwd: new URL("../../", import.meta.url),
      env: { PATH: process.env.PATH ?? "", ...env },
      encoding: "utf8",
    });

  it("fails when the variable is missing or empty", () => {
    expect(run({}).status).toBe(1);
    const empty = run({ DATABASE_URL: "" });
    expect(empty.status).toBe(1);
    expect(empty.stderr).toContain("DATABASE_URL");
  });

  it("passes when the variable is set", () => {
    expect(run({ DATABASE_URL: "postgres://example" }).status).toBe(0);
  });
});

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
      // `deploy:migrate` runs on the dev database; `npm run deploy` is production's.
      expect(text).not.toMatch(/--env production|npm run deploy(?![:\w])|wrangler versions/);
      expect([...text.matchAll(/wrangler deploy[^\n]*/g)].map((match) => match[0])).toEqual(
        file.endsWith("ci.yml") ? ["wrangler deploy --env dev"] : [],
      );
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

// The dev site is its own Worker on the dev database, deployed by CI
// after a green full run on main with the dev environment's secrets only.
describe("dev site", () => {
  it("is the flowbase-dev Worker at dev.acecrm.cloud with the dev database and the dev bar", () => {
    expect(wrangler.env.dev.name).toBe("flowbase-dev");
    expect(wrangler.env.dev.routes).toEqual([{ pattern: "dev.acecrm.cloud", custom_domain: true }]);
    expect(wrangler.env.dev.hyperdrive).toEqual([{ binding: "HYPERDRIVE", id: "925a83ae72554fdd8e25e630cc7060d8" }]);
    expect(wrangler.env.dev.vars.DEV_SITE).toBe("true");
    expect(wrangler.env.production.vars.DEV_SITE).toBeUndefined();
  });

  it("deploys only after a green full run on main, with only the three dev secrets", () => {
    const ci = read(".github/workflows/ci.yml");
    const job = ci.slice(ci.indexOf("  deploy-dev:"), ci.indexOf("  main-red:"));
    expect(job).toContain("if: github.event_name == 'push' && github.ref == 'refs/heads/main' && needs.ci-ok.result == 'success'");
    expect(job).toContain("name: dev");
    expect(job.indexOf("npm run deploy:migrate")).toBeLessThan(job.indexOf("wrangler deploy --env dev"));
    expect(job.indexOf("wrangler deploy --env dev")).toBeLessThan(job.indexOf("node scripts/check-health.mjs"));
    expect(job).toContain("HEALTH_URL: https://dev.acecrm.cloud");
    expect(new Set([...ci.matchAll(/secrets\.(\w+)/g)].map((match) => match[1]))).toEqual(
      new Set(["CLOUDFLARE_API_TOKEN", "CLOUDFLARE_ACCOUNT_ID", "DEV_DATABASE_URL"]),
    );
    // A failed dev deploy opens or comments on the main-red issue.
    expect(ci).toMatch(/needs: \[ci-ok, deploy-dev\]/);
    expect(ci).toContain("needs.deploy-dev.result == 'failure'");
  });
});

describe("non-production branches", () => {
  it("have no preview deploy script", () => {
    expect(scripts["deploy:preview"]).toBeUndefined();
    expect(Object.values(scripts).join("\n")).not.toContain("wrangler versions upload");
  });

  it("have no preview environment that could upload versions of the flowbase Worker", () => {
    expect(wrangler.env.preview).toBeUndefined();
    expect(Object.keys(wrangler.env).sort()).toEqual(["dev", "production"]);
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

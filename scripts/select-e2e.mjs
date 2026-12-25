// Chooses what the browser suite (Playwright) runs: every spec file, or none.
//
// The suite runs whole unless every changed file is one that cannot affect a
// browser test (BROWSER_IRRELEVANT: Markdown, docs, skills, the changelog, the
// other suites' tests and the scripts no test runs). No run picks spec files
// by what changed. The exceptions are the essentials of a push that only
// merges other branches in (SMOKE, on one shard) and a pull request's own
// spec files in the lane (scripts/select-tests.mjs), which run beside the
// whole suite.
//
// The whole suite runs on 15 shards. Each shard gets its own list of spec
// files from the splitter (scripts/e2e-shards.mjs), which weighs a file by the
// number of tests in it, instead of Playwright's --shard=k/N.
//
// CLI: with BASE_SHA and HEAD_SHA, prints what a pull request with that diff
// runs, without them the whole suite: `mode=` and `shards=` lines for
// $GITHUB_OUTPUT. `shards` is the e2e job's matrix: one { shard, specs, tests }
// entry per shard, specs space-separated, tests the number of tests in them.
import { execFileSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { pathToFileURL } from "node:url";
import { splitSpecs, testCounts } from "./e2e-shards.mjs";

// The whole suite's shards. Not more: GitHub runs 20 jobs of this account at a
// time, and a Release holds one of them while it waits for its own run.
export const FULL_SHARDS = 15;

// The essentials: the spec files a push that only merges other branches in
// runs, and the ones `npm run verify:e2e` always runs.
export const SMOKE = [
  "tests/e2e/core/smoke.spec.ts",
  "tests/e2e/core/auth.spec.ts",
  "tests/e2e/core/navigation.spec.ts",
  "tests/e2e/core/real-stack.spec.ts",
  "tests/e2e/settings/live-edit.spec.ts",
];

// Changes no browser test can notice. When a pull request changes nothing
// else, the suite is left out.
export const BROWSER_IRRELEVANT = [
  "**/*.md",
  "docs/**",
  "ops-templates/**",
  "tests/db/**",
  "tests/worker/**",
  "tests/**/*.test.ts",
  "tests/**/*.test.tsx",
  ".ignore",
  ".gitattributes",
  ".claude/**",
  ".agents/**",
  "changelog/**",
  "scripts/check-changelog.mjs",
  "scripts/check-changelog.d.mts",
  "scripts/release.mjs",
  "scripts/release.d.mts",
  "scripts/verify.mjs",
  "scripts/verify-e2e.mjs",
  "scripts/verify-hook.mjs",
  "scripts/ci-failures.mjs",
  "scripts/check-doc-links.mjs",
  "scripts/check-tracking-keys.mjs",
  "scripts/check-tracking-keys.d.mts",
  "scripts/check-loading-lines.mjs",
  "scripts/check-loading-lines.d.mts",
  "scripts/check-migration-order.mjs",
  "scripts/check-migration-order.d.mts",
  "scripts/check-migration-drift.mjs",
  "scripts/main-base.mjs",
  "scripts/main-base.d.mts",
  "scripts/renumber-migrations.mjs",
  "scripts/renumber-migrations.d.mts",
  "scripts/label-case.mjs",
  "scripts/label-case.d.mts",
  "scripts/label-case.json",
  "scripts/repo-map.mjs",
  "scripts/repo-map.d.mts",
];

// The e2e job's matrix entries for these specs on `count` shards. `counts`
// (tests per spec) is read from the files unless given.
export function shardMatrix(specs, count, counts) {
  return splitSpecs(specs, count, counts).shards.map((shard) => ({
    shard: shard.shard,
    specs: shard.specs.join(" "),
    tests: shard.tests,
  }));
}

// `**` spans folders, `*` stays within one.
export function globToRegExp(glob) {
  let source = "";
  for (let i = 0; i < glob.length; i++) {
    const char = glob[i];
    if (char === "*" && glob[i + 1] === "*") {
      const slash = glob[i + 2] === "/";
      source += slash ? "(?:.*/)?" : ".*";
      i += slash ? 2 : 1;
    } else if (char === "*") source += "[^/]*";
    else source += char.replace(/[.+?^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${source}$`);
}
const matches = (file, globs) => globs.some((glob) => globToRegExp(glob).test(file));

export function listSpecs(root = ".") {
  const out = [];
  const walk = (dir) => {
    for (const entry of readdirSync(join(root, dir), { withFileTypes: true })) {
      const path = `${dir}/${entry.name}`;
      if (entry.isDirectory()) walk(path);
      else if (entry.name.endsWith(".spec.ts")) out.push(path);
    }
  };
  walk("tests/e2e");
  return out.sort();
}

// Every spec on the whole suite's shards.
export function fullSuite(specs, counts, count = FULL_SHARDS) {
  return { mode: "full", specs: [], shards: shardMatrix(specs, count, counts) };
}

export const NO_SUITE = { mode: "skip", specs: [], shards: [] };

// Whether these changed files can affect a browser test.
export const affectsBrowser = (changed) => changed.some((file) => !matches(file, BROWSER_IRRELEVANT));

// What a pull request with these changed files runs: { mode: "skip" | "full",
// specs, shards }. specs is empty in "full" mode, which means every spec;
// shards always name their specs.
export function browserSuite(changed, { specs, counts = testCounts(specs), shards = FULL_SHARDS }) {
  return affectsBrowser(changed) ? fullSuite(specs, counts, shards) : NO_SUITE;
}

// The essentials on one shard: { mode: "smoke", specs, shards }.
export function smokeSuite(specs, counts = testCounts(specs)) {
  const smoke = specs.filter((spec) => SMOKE.includes(spec));
  return { mode: "smoke", specs: smoke, shards: shardMatrix(smoke, 1, counts) };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const { BASE_SHA, HEAD_SHA } = process.env;
  const changed = BASE_SHA && HEAD_SHA
    ? execFileSync("git", ["diff", "--name-only", `${BASE_SHA}...${HEAD_SHA}`], { encoding: "utf8" })
        .split("\n").filter(Boolean).map((file) => relative(".", file).replace(/\\/g, "/"))
    : null;
  const specs = listSpecs();
  const result = changed ? browserSuite(changed, { specs }) : fullSuite(specs);
  console.log(`mode=${result.mode}`);
  console.log(`shards=${JSON.stringify(result.shards)}`);
  console.error(`Playwright: ${result.mode}`);
  for (const shard of result.shards)
    console.error(`  shard ${shard.shard}: ${shard.specs.split(" ").length} spec files, ${shard.tests} tests`);
}

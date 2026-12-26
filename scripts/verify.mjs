// `npm run verify` is the author's quick check before a push: the checks of
// CI's `static` job that a branch can fail (both type checks, ESLint on the
// changed files, docs links, the repository index, the FLOW key check, the
// loading lines, the import circles, the migration order, the live-edit key manifest), and the
// Vitest files related to the change, so a push does not wait for CI to learn
// about a test the change breaks. CI runs every suite whole afterwards (scripts/select-tests.mjs).
//
// The changed files are the branch's diff from `origin/main` (its merge base),
// including uncommitted and untracked files. Vitest runs `vitest related` on
// them plus the tests `relatedTests` adds, both Vitest suites in full when
// shared test config changed, and nothing for a docs-only branch.
//
// Output is one line per check; a failing check also prints its output (long
// output is cut, and the whole log is kept under .git/flowbase-verify/).
// A pass is recorded for HEAD, so the Claude Code pre-push hook
// (scripts/verify-hook.mjs) does not run it again for the same commit.
//
// CLI: node scripts/verify.mjs [--base <ref>] [--force]
//   --base   compare with another ref (default origin/main)
//   --force  run even when HEAD already passed
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { globToRegExp } from "./select-e2e.mjs";
import { NO_TESTS } from "./select-tests.mjs";

const matches = (file, globs) => globs.some((glob) => globToRegExp(glob).test(file));
// The TypeScript 7 compiler, by its own path: npm links `tsc` to either of the
// two installed versions (docs/development.md, "Two TypeScript versions").
const TSC = "node_modules/typescript7/bin/tsc";
const LINTED = /\.(?:[cm]?[jt]sx?|css)$/;

const git = (args, cwd = ".") =>
  execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
const lines = (text) => text.split("\n").map((line) => line.trim()).filter(Boolean);

// The branch's changed files: merge base with `base` → working tree, plus
// untracked files. Paths use forward slashes, like CI's.
export function changedFiles({ base = "origin/main", cwd = "." } = {}) {
  let mergeBase;
  try {
    mergeBase = git(["merge-base", base, "HEAD"], cwd);
  } catch {
    throw new Error(`Cannot find the merge base with ${base}. Run \`git fetch origin main\` first.`);
  }
  const files = new Set([
    ...lines(git(["diff", "--name-only", mergeBase], cwd)),
    // A node_modules symlink in a second worktree is not a change.
    ...lines(git(["ls-files", "--others", "--exclude-standard"], cwd)).filter((file) => !/^node_modules\/?$/.test(file)),
  ]);
  return { mergeBase, files: [...files].map((file) => file.replace(/\\/g, "/")).sort() };
}

// Config every Vitest suite depends on: a change runs all of them in full.
export const VITEST_FULL = [
  "package.json",
  "package-lock.json",
  ".node-version",
  "vite.config.ts",
  "vitest*.ts",
  "tsconfig*.json",
  "tests/setup.ts",
  ".github/workflows/**",
];

const CODE = /\.(?:[cm]?[jt]sx?)$/;
// A test that scans folders or the git index finds its inputs at run time,
// not through imports, so `vitest related` cannot tell when it is affected.
const SCANS_TREE = /\b(?:readdirSync|globSync)\b|ls-files/;
const READS_FILES = /\b(?:readFileSync|readdirSync|globSync)\b/;

// Every Vitest file (unit, Worker and DB) with its source.
export function readTests(root = ".") {
  const out = [];
  const walk = (dir) => {
    for (const entry of readdirSync(join(root, dir), { withFileTypes: true })) {
      const path = `${dir}/${entry.name}`;
      if (entry.isDirectory()) {
        if (path !== "tests/e2e") walk(path);
      } else if (/\.test\.tsx?$/.test(entry.name)) {
        const source = readFileSync(join(root, path), "utf8");
        // A test that hands the work to a build script (scripts/*.mjs) that
        // reads source files, such as the page-layout coverage, scans too.
        const scripts = [...source.matchAll(/from "(?:\.\.\/)+(scripts\/[\w.-]+\.mjs)"/g)]
          .map((match) => join(root, match[1]))
          .filter((script) => existsSync(script))
          .map((script) => readFileSync(script, "utf8"));
        out.push({ path, source, scans: SCANS_TREE.test(source) || scripts.some((script) => READS_FILES.test(script)) });
      }
    }
  };
  walk("tests");
  return out.sort((a, b) => (a.path < b.path ? -1 : 1));
}

// Test files `vitest related` cannot find from the changed files' imports:
// changed tests, tests that name a changed file (a fixture, JSON manifest, CSS,
// SQL migration, or a source file they read as text), and tests that scan the
// source tree. Runs only when something testable changed.
export function relatedTests(changed, tests) {
  const relevant = changed.filter((file) => !matches(file, NO_TESTS));
  if (!relevant.length) return [];
  const names = [...new Set(relevant.map((file) => basename(file)))];
  const chosen = new Set();
  for (const test of tests) {
    if (relevant.includes(test.path) || (test.scans ?? SCANS_TREE.test(test.source)) || names.some((name) => test.source.includes(name)))
      chosen.add(test.path);
  }
  return [...chosen].sort();
}

// What Vitest runs for these changed files: { mode: "skip" | "full" |
// "related", related }, where `related` are the files handed to
// `vitest related`: the changed code files and the tests `relatedTests` adds.
export function vitestChoice(changed, tests, exists = existsSync) {
  const relevant = changed.filter((file) => !matches(file, NO_TESTS));
  if (!relevant.length) return { mode: "skip", related: [] };
  if (relevant.some((file) => matches(file, VITEST_FULL))) return { mode: "full", related: [] };
  return { mode: "related", related: [...new Set([...changed.filter((file) => CODE.test(file) && exists(file)), ...relatedTests(changed, tests)])].sort() };
}

// The checks for these changed files, in run order. `phase` 1 checks run in
// parallel; phase 2 (Vitest) runs after them, one suite at a time.
export function verifyChecks(changed, { tests, exists = existsSync }) {
  const checks = [];
  const skipped = [];
  if (!changed.length) return { checks, skipped: ["everything: no changes from the base"] };
  const relevant = changed.filter((file) => !matches(file, NO_TESTS));
  const vitest = vitestChoice(changed, tests, exists);
  if (relevant.length) {
    checks.push({ name: "typecheck", phase: 1, command: "node", args: [TSC, "--noEmit"] });
    checks.push({ name: "typecheck:worker", phase: 1, command: "node", args: [TSC, "--project", "tsconfig.worker.json", "--noEmit"] });
    // The rules that need types read the whole project, so they run on all of it.
    checks.push({ name: "typed lint", phase: 1, command: "npx", args: ["oxlint", "--type-aware", "src", "worker", "shared", "tests"] });
    const linted = changed.filter((file) => LINTED.test(file) && exists(file));
    if (linted.length) checks.push({ name: `eslint (${linted.length} file${linted.length === 1 ? "" : "s"})`, phase: 1, command: "npx", args: ["eslint", "--no-warn-ignored", ...linted] });
    else skipped.push("eslint: no changed code or stylesheets");
  } else {
    skipped.push("typechecks and lint: docs only");
  }
  checks.push({ name: "docs links", phase: 1, command: "node", args: ["scripts/check-doc-links.mjs"] });
  checks.push({ name: "repo index", phase: 1, command: "node", args: ["scripts/repo-map.mjs", "--check"] });
  checks.push({ name: "FLOW keys", phase: 1, command: "node", args: ["scripts/check-tracking-keys.mjs"] });
  if (relevant.length) checks.push({ name: "loading lines", phase: 1, command: "node", args: ["scripts/check-loading-lines.mjs"] });
  if (relevant.length) checks.push({ name: "import circles", phase: 1, command: "node", args: ["scripts/check-import-cycles.mjs"] });
  if (relevant.length) checks.push({ name: "migration order", phase: 1, command: "node", args: ["scripts/check-migration-order.mjs"] });
  if (relevant.length) checks.push({ name: "live-edit keys manifest", phase: 1, command: "node", args: ["scripts/live-edit-keys.mjs", "--check"] });
  if (vitest.mode === "skip") skipped.push("Vitest: docs only, as in CI");
  else if (vitest.mode === "full") {
    checks.push({ name: "Vitest frontend (full: shared test config changed)", phase: 2, command: "npx", args: ["vitest", "run"] });
    checks.push({ name: "Vitest Worker (full)", phase: 2, command: "npx", args: ["vitest", "run", "--config", "vitest.worker.config.ts"] });
  } else {
    const related = ["related", "--run", "--passWithNoTests", ...vitest.related];
    checks.push({ name: `Vitest frontend (related to ${vitest.related.length} files)`, phase: 2, command: "npx", args: ["vitest", ...related] });
    checks.push({ name: "Vitest Worker (related)", phase: 2, command: "npx", args: ["vitest", ...related, "--config", "vitest.worker.config.ts"] });
  }
  return { checks, skipped };
}

// Where verify keeps logs and the record of passing commits: inside .git, so
// nothing shows in `git status`.
export function stateDir(cwd = ".") {
  const dir = resolve(cwd, git(["rev-parse", "--git-path", "flowbase-verify"], cwd));
  mkdirSync(dir, { recursive: true });
  return dir;
}

// The key a pass is recorded under: HEAD and the merge base, only when the
// working tree is clean (uncommitted edits are not what a push sends).
export function passKey(cwd = ".") {
  if (git(["status", "--porcelain"], cwd)) return null;
  try {
    return `${git(["rev-parse", "HEAD"], cwd)}:${git(["merge-base", "origin/main", "HEAD"], cwd)}`;
  } catch {
    return null;
  }
}
export function hasPassed(kind, cwd = ".") {
  const key = passKey(cwd);
  if (!key) return false;
  try {
    return JSON.parse(readFileSync(join(stateDir(cwd), "passed.json"), "utf8"))[kind] === key;
  } catch {
    return false;
  }
}
export function recordPass(kind, cwd = ".") {
  const key = passKey(cwd);
  if (!key) return;
  const path = join(stateDir(cwd), "passed.json");
  let record = {};
  try {
    record = JSON.parse(readFileSync(path, "utf8"));
  } catch {
    // first pass
  }
  writeFileSync(path, JSON.stringify({ ...record, [kind]: key }, null, 2));
}

// Output without terminal colors.
// eslint-disable-next-line no-control-regex -- terminal colors start with the escape character
export const plain = (text) => text.replace(/\x1b\[[0-9;]*m/g, "");

// Long output keeps its start and end.
export function clip(text, max = 80) {
  const all = plain(text).split("\n");
  while (all.length && !all[all.length - 1].trim()) all.pop();
  if (all.length <= max) return all.join("\n");
  const head = Math.floor(max * 0.6);
  return [...all.slice(0, head), `… ${all.length - max} lines cut …`, ...all.slice(all.length - (max - head))].join("\n");
}

export function run(check, { cwd = ".", logDir, env = process.env } = {}) {
  const started = Date.now();
  return new Promise((done) => {
    const child = spawn(check.command, check.args, { cwd, env: { ...env, FORCE_COLOR: "0" }, shell: process.platform === "win32" });
    let output = "";
    child.stdout.on("data", (chunk) => (output += chunk));
    child.stderr.on("data", (chunk) => (output += chunk));
    child.on("error", (error) => (output += String(error)));
    child.on("close", (code) => {
      const log = logDir ? join(logDir, `${check.name.replace(/[^\w.-]+/g, "-").replace(/-+$/, "")}.log`) : null;
      if (log) writeFileSync(log, output);
      done({ ...check, ok: code === 0, seconds: Math.round((Date.now() - started) / 1000), output, log });
    });
  });
}

export const line = (result) => `${result.ok ? "✓" : "✗"} ${result.name} (${result.seconds}s)`;

export async function verify({ base = "origin/main", cwd = ".", out = console.log } = {}) {
  const { files } = changedFiles({ base, cwd });
  const { checks, skipped } = verifyChecks(files, {
    tests: readTests(cwd),
  });
  out(`verify: ${files.length} changed file${files.length === 1 ? "" : "s"} from ${base}`);
  for (const reason of skipped) out(`- skipped ${reason}`);
  const logDir = stateDir(cwd);
  const results = [];
  const report = (result) => {
    results.push(result);
    out(line(result));
    if (!result.ok) out(`${clip(result.output)}\n  (full log: ${result.log})`);
  };
  await Promise.all(checks.filter((check) => check.phase === 1).map((check) => run(check, { cwd, logDir }).then(report)));
  for (const check of checks.filter((check) => check.phase === 2)) report(await run(check, { cwd, logDir }));
  const failed = results.filter((result) => !result.ok).map((result) => result.name);
  out(failed.length ? `verify failed: ${failed.join(", ")}` : "verify passed");
  return { ok: !failed.length, failed };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const args = process.argv.slice(2);
  const at = args.indexOf("--base");
  const base = at >= 0 ? args[at + 1] : "origin/main";
  if (!args.includes("--force") && hasPassed("verify")) {
    console.log("verify: already passed for this commit (--force to run again)");
    process.exit(0);
  }
  try {
    const { ok } = await verify({ base });
    if (ok) recordPass("verify");
    process.exit(ok ? 0 : 1);
  } catch (error) {
    console.error(`verify: ${error.message}`);
    process.exit(1);
  }
}

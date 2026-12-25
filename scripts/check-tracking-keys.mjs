// `npm run check:keys` (CI `static`, `npm run verify`): code, comments, test
// names, docs and skills describe how the app works now, so they never cite a
// FLOW issue key (docs/agents-workflow.md §4.3, "No tracking history in the
// repository"). Keys belong in branches, commits, PRs, Linear and the `keys`
// field of a changelog entry.
// - Placeholder keys that only show the key format are allowed anywhere.
// - ALLOWED_PATHS hold keys as data: migrations, changelog entries, the code
//   that reads or links keys, and the tests for that code.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export const PLACEHOLDER_KEYS = ["FLOW-1", "FLOW-12", "FLOW-13", "FLOW-14", "FLOW-20", "FLOW-123", "FLOW-130"];

// A path ending in "/" covers its whole folder.
export const ALLOWED_PATHS = [
  "drizzle/",
  "changelog/unreleased/",
  "shared/generated/",
  "package-lock.json",
  "shared/changelog.ts",
  "shared/changelog.json",
  "src/features/settings/tabs/connections.tsx",
  "scripts/check-tracking-keys.mjs",
  "tests/core/agent-checks.test.ts",
  "tests/core/changelog.test.ts",
  "tests/core/release.test.ts",
  "tests/core/tracking-keys.test.ts",
  "tests/settings/demo-copy.test.ts",
];

const KEY = /\bFLOW-(\d+)\b/g;
const BINARY = /\.(?:png|jpe?g|gif|webp|ico|pdf|woff2?|ttf|otf|xlsx?|docx?|zip|gz|mp4|webm)$/i;

export const isAllowedPath = (file) =>
  ALLOWED_PATHS.some((allowed) => (allowed.endsWith("/") ? file.startsWith(allowed) : file === allowed));

// The FLOW keys in one file's text that are not placeholders, with line numbers.
export function findKeys(text) {
  const found = [];
  text.split("\n").forEach((line, index) => {
    for (const [key] of line.matchAll(KEY)) {
      if (!PLACEHOLDER_KEYS.includes(key)) found.push({ line: index + 1, key });
    }
  });
  return found;
}

// Every key outside the allowed paths, as "file:line key".
export function checkFiles(files, read) {
  const problems = [];
  for (const file of files) {
    if (isAllowedPath(file) || BINARY.test(file)) continue;
    let text;
    try {
      text = read(file);
    } catch {
      continue;
    }
    if (text.includes("\0")) continue;
    for (const { line, key } of findKeys(text)) problems.push(`${file}:${line} ${key}`);
  }
  return problems;
}

function main() {
  const files = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard"], { encoding: "utf8" })
    .split("\n")
    .filter(Boolean)
    .map((file) => file.replace(/\\/g, "/"));
  const problems = checkFiles(files, (file) => readFileSync(file, "utf8"));
  if (!problems.length) {
    console.log(`No FLOW keys outside the allowed paths in ${files.length} files.`);
    return;
  }
  console.error("FLOW keys found. Describe the behaviour instead and keep keys in the branch, commit, PR and Linear");
  console.error('(docs/agents-workflow.md §4.3, "No tracking history in the repository"):');
  for (const problem of problems) console.error(`  ${problem}`);
  process.exitCode = 1;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  await import("./check-shared-skills.mjs");
  main();
}

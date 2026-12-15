// The file changes of a Release (.github/workflows/release.yml).
// Bumps the version in package.json and package-lock.json (shared/version.ts
// reads package.json), moves every entry in changelog/unreleased/ under the new
// version in shared/changelog.json with today's date, and deletes those files.
// Refuses, changing nothing, when there are no unreleased entries.
//
// Usage: node scripts/release.mjs <patch|minor|major> [--date YYYY-MM-DD]
// Prints the new version; in Actions it also writes `version=<v>` to
// $GITHUB_OUTPUT.
import { appendFileSync, existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { bumpVersion, bumps, changelogSchema, stampRelease, unreleasedFileSchema } from "../shared/changelog.ts";

export const ENTRY_DIR = "changelog/unreleased";
export const CHANGELOG = "shared/changelog.json";

const readJson = (path) => JSON.parse(readFileSync(path, "utf8"));
const writeJson = (path, value) => writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);

// The unreleased entries, file by file in name order. A bad file stops the
// release with the file's name and the problem.
export function readUnreleased(root = ".") {
  const dir = join(root, ENTRY_DIR);
  if (!existsSync(dir)) return { files: [], entries: [] };
  const files = readdirSync(dir).filter((name) => name.endsWith(".json")).sort();
  const entries = files.flatMap((name) => {
    const parsed = unreleasedFileSchema.safeParse(readJson(join(dir, name)));
    if (!parsed.success)
      throw new Error(`${ENTRY_DIR}/${name}: ${parsed.error.issues.map((issue) => `${issue.path.join(".") || "(file)"} ${issue.message}`).join("; ")}`);
    return parsed.data;
  });
  return { files: files.map((name) => join(dir, name)), entries };
}

export function release({ bump, date, root = "." }) {
  if (!bumps.includes(bump)) throw new Error(`Choose patch, minor or major (got "${bump}").`);
  const { files, entries } = readUnreleased(root);
  if (!entries.length)
    throw new Error("Nothing to release: changelog/unreleased/ has no entries. Merge a change that adds one first.");
  const pkgPath = join(root, "package.json");
  const lockPath = join(root, "package-lock.json");
  const logPath = join(root, CHANGELOG);
  const pkg = readJson(pkgPath);
  const version = bumpVersion(pkg.version, bump);
  const log = stampRelease(changelogSchema.parse(readJson(logPath)), entries, version, date);
  pkg.version = version;
  writeJson(pkgPath, pkg);
  if (existsSync(lockPath)) {
    const lock = readJson(lockPath);
    lock.version = version;
    if (lock.packages?.[""]) lock.packages[""].version = version;
    writeJson(lockPath, lock);
  }
  writeJson(logPath, log);
  for (const file of files) rmSync(file);
  return { version, entries: entries.length };
}

const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" });

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const [bump] = process.argv.slice(2);
  const dateFlag = process.argv.indexOf("--date");
  try {
    const result = release({ bump, date: dateFlag > 0 ? process.argv[dateFlag + 1] : today() });
    console.log(`Release ${result.version}: ${result.entries} change${result.entries === 1 ? "" : "s"}.`);
    if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `version=${result.version}\n`);
  } catch (error) {
    console.log(`::error::${error.message}`);
    process.exit(1);
  }
}

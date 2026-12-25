// A PR that changes something a user can see adds a changelog entry,
// a new file in changelog/unreleased/ (changelog/README.md). CI's `static` job
// runs this on every PR: it fails when the PR touches `src/` or the Worker's
// routes without adding an entry, unless the PR has the `no-changelog` label,
// and it checks every entry file the PR adds or changes against the schema.
//
// The PR's files and labels are read from the GitHub API when the step runs,
// not from the event, so after adding the label, re-run the failed job
// (Actions › the run › Re-run failed jobs) and it passes.
//
// CLI (CI): PR_NUMBER, GITHUB_REPOSITORY and GH_TOKEN set.
// CLI (local): node scripts/check-changelog.mjs [--base origin/main] compares
// the branch with its merge base and ignores labels.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export const ENTRY_DIR = "changelog/unreleased/";
export const SKIP_LABEL = "no-changelog";
// Where a change can be seen by staff: the app's screens and the Worker's routes.
const VISIBLE = [/^src\//, /^worker\/routes\//];

export const isEntryFile = (file) => file.startsWith(ENTRY_DIR) && file.endsWith(".json");
export const needsEntry = (files) => files.some((file) => VISIBLE.some((pattern) => pattern.test(file)));

// files: [{ filename, status }] as the GitHub API lists them (status "removed"
// for a deleted file). Returns { ok, message, entryFiles }.
export function judge(files, labels) {
  const kept = files.filter((file) => file.status !== "removed").map((file) => file.filename);
  const entryFiles = kept.filter(isEntryFile);
  if (entryFiles.length) return { ok: true, entryFiles, message: `Changelog entry: ${entryFiles.join(", ")}.` };
  if (!needsEntry(files.map((file) => file.filename)))
    return { ok: true, entryFiles, message: "No changelog entry needed: nothing in src/ or worker/routes/ changed." };
  if (labels.includes(SKIP_LABEL))
    return { ok: true, entryFiles, message: `No changelog entry: the PR has the ${SKIP_LABEL} label.` };
  return {
    ok: false,
    entryFiles,
    message:
      `This PR changes src/ or worker/routes/ but adds no changelog entry. Add a file in ${ENTRY_DIR} ` +
      `(one plain-words sentence for staff, see changelog/README.md), or, when nothing a user can see changed, ` +
      `add the ${SKIP_LABEL} label and re-run this job.`,
  };
}

async function github(path, token) {
  const response = await fetch(`https://api.github.com/${path}`, {
    headers: { Accept: "application/vnd.github+json", Authorization: `Bearer ${token}`, "X-GitHub-Api-Version": "2022-11-28" },
  });
  if (!response.ok) throw new Error(`GitHub API ${path}: ${response.status} ${await response.text()}`);
  return response.json();
}

// The files a pull request changes since its branch left the base, as the
// GitHub API lists them.
export async function pullRequestFiles(repo, number, token) {
  const files = [];
  for (let page = 1; page <= 30; page += 1) {
    const batch = await github(`repos/${repo}/pulls/${number}/files?per_page=100&page=${page}`, token);
    files.push(...batch.map((file) => ({ filename: file.filename, status: file.status })));
    if (batch.length < 100) break;
  }
  return files;
}

function localFiles(base) {
  const git = (args) => execFileSync("git", args, { encoding: "utf8" }).trim();
  const mergeBase = git(["merge-base", base, "HEAD"]);
  const changed = git(["diff", "--name-status", mergeBase]).split("\n").filter(Boolean).map((line) => {
    const [status, ...paths] = line.split("\t");
    return { filename: paths.at(-1), status: status.startsWith("D") ? "removed" : "modified" };
  });
  const untracked = git(["ls-files", "--others", "--exclude-standard"]).split("\n").filter(Boolean);
  return [...changed, ...untracked.map((filename) => ({ filename, status: "added" }))];
}

// Every entry file the PR adds or changes must parse; returns the problems.
async function invalidEntries(entryFiles) {
  const { unreleasedFileSchema } = await import("../shared/changelog.ts");
  const problems = [];
  for (const file of entryFiles) {
    if (!existsSync(file)) continue;
    let json;
    try {
      json = JSON.parse(readFileSync(file, "utf8"));
    } catch (error) {
      problems.push(`${file}: not valid JSON (${error.message})`);
      continue;
    }
    const parsed = unreleasedFileSchema.safeParse(json);
    if (!parsed.success)
      for (const issue of parsed.error.issues) problems.push(`${file} ${issue.path.join(".") || "(file)"}: ${issue.message}`);
  }
  return problems;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const { PR_NUMBER: number, GITHUB_REPOSITORY: repo, GH_TOKEN: token } = process.env;
  const baseFlag = process.argv.indexOf("--base");
  const base = baseFlag > 0 ? process.argv[baseFlag + 1] : "origin/main";
  let files;
  let labels = [];
  if (number) {
    if (!repo || !token) throw new Error("PR_NUMBER needs GITHUB_REPOSITORY and GH_TOKEN.");
    files = await pullRequestFiles(repo, number, token);
    labels = (await github(`repos/${repo}/issues/${number}/labels?per_page=100`, token)).map((label) => label.name);
  } else {
    files = localFiles(base);
  }
  const result = judge(files, labels);
  const problems = await invalidEntries(result.entryFiles);
  if (!result.ok) console.log(`::error::${result.message}`);
  else console.log(result.message);
  for (const problem of problems) console.log(`::error::${problem}`);
  if (!result.ok || problems.length) process.exit(1);
}

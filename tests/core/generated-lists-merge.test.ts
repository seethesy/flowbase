import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

// Two branches that each add to a generated list merge by themselves, in a
// small throwaway repository with this repository's .gitattributes.
let repo: string;
const git = (...args: string[]) =>
  execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.test", "-c", "commit.gpgsign=false", ...args], {
    cwd: repo, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
  });
const write = (path: string, text: string) => {
  mkdirSync(dirname(join(repo, path)), { recursive: true });
  writeFileSync(join(repo, path), text);
};
const run = (script: string, ...args: string[]) => {
  const { status, stdout, stderr } = spawnSync(process.execPath, [resolve("scripts", script), ...args], { cwd: repo, encoding: "utf8" });
  return { status, output: stdout + stderr };
};
const commit = (message: string) => { git("add", "-A"); git("commit", "-qm", message); };
const screen = (name: string) => `export const ${name} = () => <T id="events.${name.toLowerCase()}.title">${name}</T>;\n`;

beforeEach(() => {
  repo = mkdtempSync(join(tmpdir(), "generated-lists-"));
  git("init", "-q", "-b", "main");
  cpSync(".gitattributes", join(repo, ".gitattributes"));
  write("tests/e2e/areas.json", JSON.stringify({ areas: { events: { paths: ["src/features/events/**"] } } }));
  write("REPO_MAP.md", "| Events | `events` |\n[Index](docs/repo-index.md)\n");
  mkdirSync(join(repo, "docs/features"), { recursive: true });
  write("worker/app.ts", "");
  write("src/app/router.tsx", "");
  write("src/app/navigation.ts", "export const navigationGroups = [];\n");
  write("shared/layout.ts", "export const layoutTables = {};\nexport const recordPages = {};\n");
  mkdirSync(join(repo, "shared/generated"), { recursive: true });
  for (const name of ["Alpha", "Zulu"]) write(`src/features/events/${name.toLowerCase()}.tsx`, screen(name));
});
afterEach(() => { rmSync(repo, { recursive: true, force: true }); });

// Each branch adds a screen beside the other's, regenerates the list and commits; then they merge.
function mergeTwoBranches(script: string) {
  const regenerate = () => expect(run(script)).toMatchObject({ status: 0 });
  regenerate();
  commit("base");
  for (const [branch, name] of [["one", "Mike"], ["two", "November"]]) {
    git("switch", "-q", "-c", branch, "main");
    write(`src/features/events/${name.toLowerCase()}.tsx`, screen(name));
    regenerate();
    commit(branch);
  }
  // Throws on a conflict.
  git("merge", "-q", "--no-edit", "one");
}

describe("generated lists", () => {
  it.each([
    { script: "repo-map.mjs", list: "docs/repo-index.md", command: "npm run repo-map", entries: ["src/features/events/mike.tsx", "src/features/events/november.tsx"] },
    { script: "live-edit-keys.mjs", list: "shared/generated/live-edit-keys.json", command: "npm run live-edit:keys", entries: ["events.mike.title", "events.november.title"] },
  ])("$list merges when two branches each add to it", ({ script, list, command, entries }) => {
    mergeTwoBranches(script);
    const merged = readFileSync(join(repo, list), "utf8");
    expect(merged).not.toContain("<<<<<<<");
    for (const entry of entries) expect(merged).toContain(entry);
    // The check passes, or names the one command that repairs the list.
    const check = run(script, "--check");
    expect(check.status === 0 || check.output.includes(command), check.output).toBe(true);
    run(script);
    expect(run(script, "--check")).toMatchObject({ status: 0 });
  }, 30_000);

  it("names the command for a wording list that is not valid JSON", () => {
    write("shared/generated/live-edit-keys.json", '{ "version": 1\n  "copy": {}\n');
    const check = run("live-edit-keys.mjs", "--check");
    expect(check.status).toBe(1);
    expect(check.output).toContain("npm run live-edit:keys");
    // CI's static job runs this check as a step of its own.
    expect(readFileSync(".github/workflows/ci.yml", "utf8")).toContain("- run: node scripts/live-edit-keys.mjs --check\n");
  });

  it("are the only files git merges line by line", () => {
    const lines = readFileSync(".gitattributes", "utf8").split(/\r?\n/).filter((line) => line && !line.startsWith("#"));
    expect(lines.filter((line) => /\bmerge\b/.test(line))).toEqual([
      "docs/repo-index.md merge=union",
      "shared/generated/live-edit-keys.json merge=union",
    ]);
    expect(lines.filter((line) => line.includes("linguist-generated=true"))).toHaveLength(3);
  });
});

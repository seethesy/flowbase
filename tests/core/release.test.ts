import { afterEach, describe, expect, it } from "vitest";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { release } from "../../scripts/release.mjs";
import { judge, SKIP_LABEL } from "../../scripts/check-changelog.mjs";

// The Release's file changes, and the PR changelog check.
let dir = "";
const json = (path: string) => JSON.parse(readFileSync(join(dir, path), "utf8"));

function copyRepo(entries: unknown[] | null) {
  dir = mkdtempSync(join(tmpdir(), "release-"));
  mkdirSync(join(dir, "shared"));
  for (const file of ["package.json", "package-lock.json", "shared/changelog.json"])
    cpSync(file, join(dir, file));
  const pkg = json("package.json");
  pkg.version = "0.1.0";
  writeFileSync(join(dir, "package.json"), JSON.stringify(pkg));
  writeFileSync(join(dir, "shared/changelog.json"), JSON.stringify({
    versions: [{ version: "0.1.0", date: "2026-12-09", entries: [{ kind: "New", text: "Leads come in.", area: "Leads" }] }],
  }));
  mkdirSync(join(dir, "changelog/unreleased"), { recursive: true });
  if (entries) entries.forEach((entry, index) => writeFileSync(join(dir, `changelog/unreleased/pr-${index}.json`), JSON.stringify(entry)));
}

afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = "";
});

describe("Release", () => {
  it("minor on 0.1.0 makes 0.2.0, stamps the changelog with the date and empties unreleased", () => {
    copyRepo([
      { kind: "New", text: "Help shows what's new.", area: "Help", keys: ["FLOW-798"] },
      [{ kind: "Fixed", text: "Print opens at once.", area: "Documents" }],
    ]);
    expect(release({ bump: "minor", date: "2026-12-12", root: dir })).toEqual({ version: "0.2.0", entries: 2 });
    expect(json("package.json").version).toBe("0.2.0");
    const lock = json("package-lock.json");
    expect([lock.version, lock.packages[""].version]).toEqual(["0.2.0", "0.2.0"]);
    const log = json("shared/changelog.json");
    expect(log.versions.map((item: { version: string }) => item.version)).toEqual(["0.2.0", "0.1.0"]);
    expect(log.versions[0].date).toBe("2026-12-12");
    expect(log.versions[0].entries.map((item: { text: string }) => item.text)).toEqual(["Help shows what's new.", "Print opens at once."]);
    expect(readdirSync(join(dir, "changelog/unreleased"))).toEqual([]);
  });

  it("refuses with a clear message, changing nothing, when there are no unreleased entries", () => {
    copyRepo(null);
    expect(() => release({ bump: "patch", date: "2026-12-12", root: dir })).toThrow(/Nothing to release/);
    expect(json("package.json").version).toBe("0.1.0");
    expect(json("shared/changelog.json").versions).toHaveLength(1);
  });

  it("refuses a bad entry file, naming it, and an unknown bump", () => {
    copyRepo([{ kind: "Feature", text: "Something.", area: "Help" }]);
    expect(() => release({ bump: "minor", date: "2026-12-12", root: dir })).toThrow(/pr-0\.json/);
    expect(existsSync(join(dir, "changelog/unreleased/pr-0.json"))).toBe(true);
    expect(() => release({ bump: "huge", date: "2026-12-12", root: dir })).toThrow(/patch, minor or major/);
  });
});

describe("changelog check on PRs", () => {
  const files = (...names: string[]) => names.map((filename) => ({ filename, status: "modified" }));

  it("fails a PR changing src/ or worker/routes/ without an entry", () => {
    expect(judge(files("src/features/home/help.tsx"), []).ok).toBe(false);
    expect(judge(files("worker/routes/settings/users.ts"), []).ok).toBe(false);
    expect(judge(files("src/app/App.tsx"), []).message).toContain(SKIP_LABEL);
  });

  it("passes it with an entry file or the no-changelog label", () => {
    expect(judge(files("src/app/App.tsx", "changelog/unreleased/flow-1.json"), []).ok).toBe(true);
    expect(judge(files("src/app/App.tsx"), [SKIP_LABEL]).ok).toBe(true);
  });

  it("asks nothing of tests, docs, CI or other Worker code, and a deleted entry does not count", () => {
    expect(judge(files("tests/core/x.test.ts", "docs/development.md", ".github/workflows/ci.yml", "worker/records/x.ts"), []).ok).toBe(true);
    expect(judge([{ filename: "src/app/App.tsx", status: "modified" }, { filename: "changelog/unreleased/old.json", status: "removed" }], []).ok).toBe(false);
  });
});

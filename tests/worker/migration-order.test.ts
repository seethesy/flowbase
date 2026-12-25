import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { migrationProblems, type Journal } from "../../scripts/check-migration-order.mjs";
import { lostSinceMain, MANIFEST_PATH, type LiveEditManifest } from "../../scripts/live-edit-keys.mjs";
import { ThrowawayRepo } from "./throwaway-repo";

const script = fileURLToPath(new URL("../../scripts/check-migration-order.mjs", import.meta.url));
const entry = (tag: string, when: number) => ({ idx: Number(tag.slice(0, 4)), version: "7", when, tag, breakpoints: true });
const journal = (...entries: ReturnType<typeof entry>[]): Journal => ({ version: "7", dialect: "postgresql", entries });
const files = (list: Journal) => list.entries.map(({ tag }) => `${tag}.sql`);
const problems = (base: Journal, head: Journal) => migrationProblems(base, head, files(head));

const first = entry("0000_first", 1000);
const second = entry("0001_second", 2000);
const main = journal(first, second);

describe("the migration list compared with main's", () => {
  it("passes a new migration that is newer than main's last, and main's own list", () => {
    expect(problems(main, journal(first, second, entry("0002_new", 3000)))).toEqual([]);
    expect(problems(main, main)).toEqual([]);
  });

  it("names a new migration that is older than main's last, or than the one before it", () => {
    expect(problems(main, journal(first, second, entry("0002_new", 1500)))).toEqual([
      expect.stringMatching(/^0002_new: .*the last migration on main.*npm run db:renumber/),
    ]);
    expect(problems(main, journal(first, second, entry("0002_new", 3000), entry("0003_newer", 2500)))).toEqual([expect.stringMatching(/^0003_newer: /)]);
  });

  it.each([
    ["changed", journal(first, entry("0001_second", 2500)), /^0001_second: changed since main \("when" was 2000, is 2500\)/],
    ["moved", journal(second, first), /^0000_first: moved from place 0 to place 1/],
    ["left out", journal(first), /^0001_second: .*left it out/],
    ["renumbered", journal(first, entry("0002_second", 2000)), /^0001_second: .*lists it as 0002_second/],
  ])("names an entry of main that was %s", (_how, head, message) => {
    expect(problems(main, head)).toEqual(expect.arrayContaining([expect.stringMatching(message)]));
  });

  it("names a migration listed twice, an entry without its file and a file without its entry", () => {
    const twice = journal(first, second, entry("0002_second", 3000));
    expect(problems(main, twice)).toEqual([expect.stringMatching(/^0002_second: listed twice \(also as 0001_second\)/)]);
    expect(migrationProblems(null, main, ["0000_first.sql", "0002_stray.sql"])).toEqual([
      expect.stringMatching(/^0001_second: .*does not exist/),
      expect.stringMatching(/^0002_stray\.sql: .*does not list it/),
    ]);
  });
});

const manifest = (...keys: string[]): LiveEditManifest => ({
  version: 1,
  copy: Object.fromEntries(keys.map((key) => [key, []])),
  copyPrefixes: [],
  layout: {},
  tables: [],
  nav: [],
});
const none = { copy: {}, blocks: {}, removed: { copy: [], blocks: [] } };
const state = (list: Journal, keys: LiveEditManifest) => ({
  "drizzle/meta/_journal.json": JSON.stringify(list),
  ...Object.fromEntries(files(list).map((file) => [`drizzle/${file}`, "select 1;"])),
  [MANIFEST_PATH]: JSON.stringify(keys),
});

describe("both checks in checkouts like CI's", () => {
  const repos: ThrowawayRepo[] = [];
  const track = (repo: ThrowawayRepo) => (repos.push(repo), repo);
  afterEach(() => repos.splice(0).forEach((repo) => repo.remove()));

  const github = { GITHUB_ACTIONS: "true" };
  const order = (repo: ThrowawayRepo, env: Record<string, string> = github) => {
    const result = spawnSync(process.execPath, [script], { cwd: repo.dir, encoding: "utf8", env: { ...process.env, GITHUB_ACTIONS: "", ...env } });
    return { status: result.status, output: result.stdout + result.stderr };
  };
  const wording = (repo: ThrowawayRepo, head: LiveEditManifest, env: Record<string, string> = github) => {
    const said: string[] = [];
    return { lost: lostSinceMain(head, none, { cwd: repo.dir, env, log: (text) => said.push(text) }), said: said.join("\n") };
  };

  // main has two migrations and two wording keys; the branch adds an older
  // migration and drops a key.
  const wrong = journal(first, second, entry("0002_new", 1500));
  const origin = () => {
    const repo = track(new ThrowawayRepo());
    repo.commit("before", state(journal(first), manifest("a.kept", "a.dropped")));
    repo.commit("main", state(main, manifest("a.kept", "a.dropped")));
    return repo;
  };

  it("compares a pull request's merge commit with main", () => {
    const from = origin();
    from.git("switch", "-q", "-c", "branch");
    from.commit("branch", state(wrong, manifest("a.kept")));
    from.git("switch", "-q", "main");
    const tip = from.commit("main goes on", { "README.md": "text" });
    from.git("switch", "-q", "-c", "pull");
    from.git("merge", "-q", "--no-ff", "-m", "merge", "branch");
    const repo = track(new ThrowawayRepo({ clone: { of: from, args: ["-b", "pull"] } }));
    const result = order(repo);
    expect(result.status).toBe(1);
    expect(result.output).toContain("0002_new");
    expect(result.output).toContain(tip.slice(0, 12));
    expect(wording(repo, manifest("a.kept"))).toEqual({
      lost: [expect.stringContaining("a.dropped")],
      said: expect.stringContaining(tip.slice(0, 12)),
    });
  });

  it("compares main with the commit before the merge", () => {
    const from = origin();
    const before = from.git("rev-parse", "HEAD");
    from.git("switch", "-q", "-c", "branch");
    from.commit("one", { "README.md": "text" });
    from.commit("two", state(wrong, manifest("a.kept")));
    from.git("switch", "-q", "main");
    from.git("merge", "-q", "--no-ff", "-m", "merge", "branch");
    const repo = track(new ThrowawayRepo({ clone: { of: from, args: [] } }));
    expect(order(repo)).toEqual({ status: 1, output: expect.stringContaining(before.slice(0, 12)) });
    expect(wording(repo, manifest("a.kept")).lost).toEqual([expect.stringContaining("a.dropped")]);
  });

  it("passes a branch that has not merged main's newest migration yet", () => {
    const from = origin();
    from.git("switch", "-q", "-c", "branch");
    from.commit("branch", state(journal(first, second, entry("0002_new", 3000)), manifest("a.kept", "a.dropped")));
    from.git("switch", "-q", "main");
    from.commit("newer", state(journal(first, second, entry("0002_newer", 4000)), manifest("a.kept", "a.dropped", "a.new")));
    const repo = track(new ThrowawayRepo({ clone: { of: from, args: ["-b", "branch"] } }));
    expect(order(repo).status).toBe(0);
    expect(wording(repo, manifest("a.kept", "a.dropped")).lost).toEqual([]);
  });

  it.each([
    ["main", ["--depth=1"]],
    ["a branch", ["--depth=1", "--single-branch", "-b", "branch"]],
  ])("one commit of %s only: fails in GitHub Actions, and elsewhere says so and passes", (_what, args) => {
    const from = origin();
    from.git("branch", "branch");
    const repo = track(new ThrowawayRepo({ clone: { of: from, args } }));
    expect(order(repo)).toEqual({ status: 1, output: expect.stringMatching(/nothing to compare with.*fetch-depth: 0/) });
    expect(() => wording(repo, manifest("a.kept"))).toThrow(/nothing to compare with.*fetch-depth: 0/);
    expect(order(repo, {})).toEqual({ status: 0, output: expect.stringContaining("not compared with main") });
    expect(wording(repo, manifest("a.kept"), {})).toEqual({ lost: [], said: expect.stringContaining("not compared with main") });
  });
});

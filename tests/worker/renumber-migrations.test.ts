import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, readdirSync, readFileSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { migrationProblems, type Journal } from "../../scripts/check-migration-order.mjs";
import { additions, renumber, report, Stop, touchedTables, type Snapshot } from "../../scripts/renumber-migrations.mjs";
import { ThrowawayRepo } from "./throwaway-repo";

const root = fileURLToPath(new URL("../../", import.meta.url));
// Each test runs git a few hundred times.
vi.setConfig({ testTimeout: 60_000 });

const repos: ThrowawayRepo[] = [];
let usual: ThrowawayRepo | undefined;
afterEach(() => repos.splice(0).forEach((repo) => repo.remove()));
afterAll(() => usual?.remove());

// A side's drizzle/ folder on small invented lists: [tag, when, sql] per
// migration, and the tables of its snapshot ("table: columns").
type Row = [tag: string, when: number, sql?: string];
type Tables = Record<string, string[]>;
const table = (name: string, columns: string[], checks: Record<string, string> = {}) => ({
  name,
  columns: Object.fromEntries(columns.map((column) => [column, { name: column, type: "text" }])),
  indexes: {},
  foreignKeys: {},
  checkConstraints: Object.fromEntries(Object.entries(checks).map(([check, value]) => [check, { name: check, value }])),
});
const snapshotText = (id: string, tables: Record<string, object>) =>
  JSON.stringify({ id, prevId: `before-${id}`, version: "7", dialect: "postgresql", tables, enums: {} }, null, 2);
const plain = (tables: Tables) => Object.fromEntries(Object.entries(tables).map(([name, columns]) => [`public.${name}`, table(name, columns)]));
const journalText = (rows: Row[]) =>
  JSON.stringify({
    version: "7",
    dialect: "postgresql",
    entries: rows.map(([tag, when]) => ({ idx: Number(tag.slice(0, 4)), version: "7", when, tag, breakpoints: true })),
  }, null, 2);

// Replaces the whole folder, as a commit of `repo`.
function side(repo: ThrowawayRepo, id: string, rows: Row[], tables: Record<string, object>, more: Record<string, string> = {}) {
  repo.git("rm", "-rq", "--ignore-unmatch", "drizzle");
  return repo.commit(id, {
    "drizzle/meta/_journal.json": journalText(rows),
    [`drizzle/meta/${rows.at(-1)![0].slice(0, 4)}_snapshot.json`]: snapshotText(id, tables),
    ...Object.fromEntries(rows.map(([tag, , sql]) => [`drizzle/${tag}.sql`, sql ?? "select 1;"])),
    ...more,
  });
}

const drizzle = (repo: ThrowawayRepo) => {
  const files = readdirSync(join(repo.dir, "drizzle"));
  const metas = readdirSync(join(repo.dir, "drizzle/meta")).filter((file) => file.endsWith("_snapshot.json"));
  expect(metas).toHaveLength(1);
  const read = (path: string) => readFileSync(join(repo.dir, "drizzle", path), "utf8");
  return {
    journal: JSON.parse(read("meta/_journal.json")) as Journal,
    sql: Object.fromEntries(files.filter((file) => file.endsWith(".sql")).map((file) => [file, read(file)])),
    snapshot: JSON.parse(read(`meta/${metas[0]}`)) as Snapshot,
    file: metas[0],
  };
};
const tags = (repo: ThrowawayRepo) => drizzle(repo).journal.entries.map((entry) => entry.tag);
const columnsOf = (snapshot: Snapshot, name: string) => Object.keys((snapshot.tables[`public.${name}`] as ReturnType<typeof table>).columns);
// The staged and the working state: every index entry, and every file with its content.
const everything = (repo: ThrowawayRepo) => [
  repo.git("ls-files", "--stage"),
  ...readdirSync(repo.dir, { recursive: true, withFileTypes: true })
    .filter((file) => file.isFile() && !file.parentPath.includes(".git"))
    .map((file) => join(file.parentPath, file.name))
    .sort()
    .map((path) => `${path}: ${readFileSync(path, "utf8")}`),
];
const merge = (repo: ThrowawayRepo, other: string) =>
  spawnSync("git", ["merge", "--no-ff", "--no-commit", other], { cwd: repo.dir, encoding: "utf8" }).status;

const START: Row[] = [["0000_first", 1000, 'CREATE TABLE "clients" ("id" text);']];
const NOTES = 'ALTER TABLE "clients" ADD COLUMN "notes" text;';
const PHONE = 'ALTER TABLE "clients" ADD COLUMN "phone" text;';
const MAIN: Row[] = [...START, ["0001_phone", 3000, PHONE]];

// main has 0000 and then adds 0001_phone; `branch` left before that and adds 0001_notes.
// Without changes to the branch, a copy of one repository made once.
function clash(branch?: { rows?: Row[]; tables?: Tables; files?: Record<string, string> }) {
  const repo = branch ? makeClash(branch) : new ThrowawayRepo({ copy: (usual ??= makeClash({})) });
  repos.push(repo);
  return repo;
}
function makeClash(branch: { rows?: Row[]; tables?: Tables; files?: Record<string, string> }) {
  const repo = new ThrowawayRepo();
  side(repo, "start", START, plain({ clients: ["id"] }), { "README.md": "start\n" });
  repo.git("switch", "-q", "-c", "branch");
  side(repo, "branch", branch.rows ?? [...START, ["0001_notes", 2000, NOTES]], plain(branch.tables ?? { clients: ["id", "notes"] }), branch.files);
  repo.git("switch", "-q", "main");
  side(repo, "main", MAIN, plain({ clients: ["id", "phone"] }));
  repo.git("switch", "-q", "branch");
  return repo;
}

describe("npm run db:renumber", () => {
  it("lists main's migrations first and moves the branch's own behind them, in the middle of the merge", () => {
    const repo = clash({ files: { "tests/notes.ts": 'read("drizzle/0001_notes.sql");\nread("0001_phone");\n// migration 0001\n', "docs/a.md": "0001_other 10001\n" } });
    const before = drizzle(repo).sql["0001_notes.sql"];
    expect(merge(repo, "main")).toBe(1);
    const result = renumber(repo.dir);

    const after = drizzle(repo);
    expect(after.journal.entries.map(({ tag, when, idx }) => [idx, tag, when])).toEqual([[0, "0000_first", 1000], [1, "0001_phone", 3000], [2, "0002_notes", 3001]]);
    expect(after.sql).toEqual({ "0000_first.sql": START[0][2], "0001_phone.sql": PHONE, "0002_notes.sql": before });
    expect(after.file).toBe("0002_snapshot.json");
    expect(columnsOf(after.snapshot, "clients").sort()).toEqual(["id", "notes", "phone"]);
    expect([after.snapshot.id, after.snapshot.prevId]).toEqual(["branch", "main"]);
    const main = JSON.parse(repo.git("show", "main:drizzle/meta/_journal.json")) as Journal;
    expect(migrationProblems(main, after.journal, Object.keys(after.sql))).toEqual([]);

    expect(result.moved).toEqual([{ from: "0001_notes", to: "0002_notes" }]);
    expect(result.sharedTables).toEqual(["clients"]);
    expect(result.mentions).toEqual(['tests/notes.ts:1: read("drizzle/0001_notes.sql");', "tests/notes.ts:3: // migration 0001"]);
    expect(report(result)).toMatch(/0001_notes -> 0002_notes[\s\S]*tests\/notes\.ts:1[\s\S]*change clients/);

    // The merge can be committed as it is, and neither a second run nor one after the commit changes anything.
    expect(repo.git("diff", "--name-only", "--diff-filter=U")).toBe("");
    const state = everything(repo);
    expect(renumber(repo.dir).changed).toBe(false);
    expect(everything(repo)).toEqual(state);
    repo.git("commit", "-qm", "merge");
    expect(renumber(repo.dir).changed).toBe(false);
    expect(repo.git("status", "--porcelain")).toBe("");
  });

  it("repairs a merge that was committed with one number twice, also under later commits, like in the middle of it", () => {
    const repo = clash();
    merge(repo, "main");
    renumber(repo.dir);
    const right = drizzle(repo);
    repo.git("merge", "--abort");

    merge(repo, "main");
    const both: Row[] = [...MAIN, ["0001_notes", 2000, NOTES]];
    repo.commit("merged by hand", { "drizzle/meta/_journal.json": journalText(both), "drizzle/meta/0001_snapshot.json": snapshotText("hand", plain({ clients: ["id"] })) });
    repo.commit("later work", { "README.md": "later\n" });
    expect(renumber(repo.dir)).toMatchObject({ merging: false, changed: true });
    expect(drizzle(repo)).toEqual(right);
    expect(repo.git("diff", "--cached", "--name-only").split("\n").every((path) => path.startsWith("drizzle/"))).toBe(true);
    repo.commit("repair");
    expect(renumber(repo.dir).changed).toBe(false);
  });

  it("keeps each migration once on a branch that was renumbered before", () => {
    const repo = clash();
    merge(repo, "main");
    renumber(repo.dir);
    repo.git("commit", "-qm", "first merge");
    repo.git("switch", "-q", "main");
    side(repo, "main2", [...MAIN, ["0002_email", 5000, 'ALTER TABLE "clients" ADD COLUMN "email" text;']], plain({ clients: ["id", "phone", "email"] }));
    repo.git("switch", "-q", "branch");
    merge(repo, "main");
    renumber(repo.dir);
    expect(tags(repo)).toEqual(["0000_first", "0001_phone", "0002_email", "0003_notes"]);
    expect(columnsOf(drizzle(repo).snapshot, "clients").sort()).toEqual(["email", "id", "notes", "phone"]);
  });

  it("puts two branches together: main's newest, then the checked-out side's own, then the other's", () => {
    const repo = clash();
    repo.git("switch", "-q", "main");
    repo.git("switch", "-q", "-c", "other");
    side(repo, "other", [...MAIN, ["0002_tags", 4000, 'CREATE TABLE "tags" ("id" text);']], plain({ clients: ["id", "phone"], tags: ["id"] }));
    repo.git("switch", "-q", "branch");
    merge(repo, "other");
    renumber(repo.dir);
    expect(tags(repo)).toEqual(["0000_first", "0001_phone", "0002_notes", "0003_tags"]);
    expect(migrationProblems(null, drizzle(repo).journal, Object.keys(drizzle(repo).sql))).toEqual([]);
  });

  it("drops from the snapshot what the branch's own migration drops, and nothing else", () => {
    const repo = clash({ rows: [...START, ["0001_drop", 2000, 'ALTER TABLE "clients" DROP COLUMN "id";']], tables: { clients: [] } });
    merge(repo, "main");
    renumber(repo.dir);
    expect(columnsOf(drizzle(repo).snapshot, "clients")).toEqual(["phone"]);
  });
});

describe("npm run db:renumber stops, and leaves the working folder as it was", () => {
  const expectStop = (repo: ThrowawayRepo, reason: RegExp) => {
    const before = everything(repo);
    let stop: unknown;
    try {
      renumber(repo.dir);
    } catch (error) {
      stop = error;
    }
    expect(stop).toBeInstanceOf(Stop);
    expect(String(stop)).toMatch(reason);
    expect(everything(repo)).toEqual(before);
  };

  it("when files outside drizzle/ still have conflicts", () => {
    const repo = clash({ files: { "README.md": "branch\n" } });
    repo.git("switch", "-q", "main");
    repo.commit("text", { "README.md": "main\n" });
    repo.git("switch", "-q", "branch");
    merge(repo, "main");
    expectStop(repo, /outside drizzle\/ still have conflicts: README\.md/);
  });

  it("when main can't be found", () => {
    const repo = clash();
    repo.git("branch", "-m", "main", "trunk");
    merge(repo, "trunk");
    expectStop(repo, /main can't be found/);
  });

  it("when both sides changed the same thing in the schema in different ways", () => {
    const repo = new ThrowawayRepo();
    repos.push(repo);
    const kinds = (value: string) => ({ "public.clients": table("clients", ["id"], { clients_kind_check: value }) });
    side(repo, "start", START, kinds("in ('a')"));
    repo.git("switch", "-q", "-c", "branch");
    side(repo, "branch", [...START, ["0001_b", 2000]], kinds("in ('a', 'b')"));
    repo.git("switch", "-q", "main");
    side(repo, "main", [...START, ["0001_c", 3000]], kinds("in ('a', 'c')"));
    repo.git("switch", "-q", "branch");
    merge(repo, "main");
    expectStop(repo, /same thing in the schema in different ways: tables › public\.clients › checkConstraints › clients_kind_check › value/);
  });

  it("when one migration has different SQL on the two sides", () => {
    const repo = clash({ rows: [...START, ["0001_phone", 2000, `${PHONE}\nselect 1;`]], tables: { clients: ["id", "phone"] } });
    merge(repo, "main");
    expectStop(repo, /phone has different SQL on the two sides/);
  });

  it("when a commit after the merge added or removed a migration", () => {
    const repo = clash();
    merge(repo, "main");
    renumber(repo.dir);
    repo.git("commit", "-qm", "merge");
    repo.commit("one more", { "drizzle/0003_more.sql": "select 1;" });
    expectStop(repo, /0003_more\.sql was added after the merge/);
    repo.commit("without it", { "drizzle/0003_more.sql": null, "drizzle/0002_notes.sql": null });
    expectStop(repo, /0002_notes\.sql was removed after the merge/);
  });

  it("when a side's snapshot lacks what its own migrations add", () => {
    const repo = clash({ tables: { clients: ["id"] } });
    merge(repo, "main");
    expectStop(repo, /snapshot of HEAD's side lacks what its own migrations add: column clients\.notes/);
  });

  it("when a side's list can't be read or used", () => {
    const repo = clash();
    repo.commit("broken", { "drizzle/meta/_journal.json": "<<<<<<< HEAD" });
    merge(repo, "main");
    expectStop(repo, /migration list of HEAD's side can't be read/);

    const twice = clash({ rows: [...START, ["0001_notes", 2000, NOTES], ["0002_notes", 2500, NOTES]] });
    merge(twice, "main");
    expectStop(twice, /lists notes twice/);
  });

  it("when there is no merge", () => {
    expectStop(clash(), /no merge to repair/);
  });
});

it("reads what a migration adds and which tables it changes from its SQL", () => {
  const sql = [
    `-- CREATE TABLE "no" ("id" text);
     CREATE TABLE "a" ("id" uuid PRIMARY KEY DEFAULT gen_random_uuid(), "kind" text DEFAULT 'x, "y"; z', CONSTRAINT "a_kind_check" CHECK ("a"."kind" in ('p', 'q')));--> statement-breakpoint
     ALTER TABLE "a" ADD COLUMN "gone" text, ADD COLUMN "kept" text;
     CREATE UNIQUE INDEX "a_kept_idx" ON "a" USING btree ("kept") WHERE "a"."kept" is not null;`,
    `ALTER TABLE "public"."a" DROP COLUMN "gone";
     ALTER TABLE "a" RENAME COLUMN "kept" TO "named";
     DROP INDEX "a_kept_idx";
     CREATE FUNCTION f() RETURNS trigger AS $$ BEGIN UPDATE "hidden" SET x = 1; END; $$ LANGUAGE plpgsql;
     WITH moved AS (SELECT 1) UPDATE "b" SET "x" = 1;
     INSERT INTO "c" ("id") VALUES ('1; DELETE FROM "d"');`,
  ];
  expect(additions(sql).sort()).toEqual(["column a.id", "column a.kind", "column a.named", "constraint a.a_kind_check", "table a"]);
  expect([...touchedTables(sql)].sort()).toEqual(["a", "b", "c"]);
});

// With Drizzle itself: the merged list and snapshot are what it would continue from.
it("npm run db:check passes on the committed merge, and still fails for a column without a migration", () => {
  const repo = new ThrowawayRepo();
  repos.push(repo);
  symlinkSync(join(root, "node_modules"), join(repo.dir, "node_modules"), "junction");
  mkdirSync(join(repo.dir, "scripts"));
  for (const script of ["check-migration-order.mjs", "check-migration-drift.mjs", "main-base.mjs", "prune-snapshots.mjs"])
    copyFileSync(join(root, "scripts", script), join(repo.dir, "scripts", script));
  const schema = (...columns: string[]) =>
    `import { pgTable, text } from "drizzle-orm/pg-core";\nexport const clients = pgTable("clients", {\n  id: text("id"),\n${columns.map((name) => `  ${name}: text("${name}"),\n`).join("\n\n\n\n")}});\n`;
  const node = (...args: string[]) => spawnSync(process.execPath, args, { cwd: repo.dir, encoding: "utf8" });
  const generate = (name: string, ...columns: string[]) => {
    repo.write({ "schema.ts": schema(...columns) });
    execFileSync(process.execPath, ["node_modules/drizzle-kit/bin.cjs", "generate", `--name=${name}`], { cwd: repo.dir, stdio: "pipe" });
    execFileSync(process.execPath, ["scripts/prune-snapshots.mjs"], { cwd: repo.dir, stdio: "pipe" });
    repo.commit(name);
  };
  repo.write({ ".gitignore": "node_modules\n", "package.json": '{"type":"module"}', "drizzle.config.ts": 'export default { dialect: "postgresql", schema: "./schema.ts", out: "./drizzle" };\n' });
  generate("first");
  repo.git("switch", "-q", "-c", "branch");
  generate("notes", "notes");
  repo.git("switch", "-q", "main");
  generate("phone", "phone");
  repo.git("switch", "-q", "branch");
  merge(repo, "main");
  repo.write({ "schema.ts": schema("notes", "phone") });
  repo.git("add", "schema.ts");
  renumber(repo.dir);
  repo.git("commit", "-qm", "merge");
  const passed = node("scripts/check-migration-drift.mjs");
  expect([passed.status, passed.stderr]).toEqual([0, ""]);
  expect(passed.stdout).toMatch(/^Migration order: compared with /);
  repo.commit("a column without a migration", { "schema.ts": schema("notes", "phone", "lost") });
  expect(renumber(repo.dir).changed).toBe(false);
  expect(node("scripts/check-migration-drift.mjs")).toMatchObject({ status: 1, stderr: expect.stringContaining("Schema and committed migrations differ") });
});

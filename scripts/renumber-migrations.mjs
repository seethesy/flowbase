// Puts the migrations of both sides of a merge into one list, after two
// branches used the same number.
//
//   npm run db:renumber
//
// Run it in the middle of a merge, once every conflict outside drizzle/ is
// solved: it solves the ones in drizzle/ and stages the result. Run after the
// merge was committed (also with commits on top), it repairs the branch's
// newest merge, and its result is a commit of its own. A second run changes
// nothing.
//
// The list: main's migrations as they are, whichever side brings them, then
// HEAD's own, then the other side's own. A migration is recognized by its name
// (the tag without its number) and listed once. One that cannot keep its place
// gets the next free number and a time later than the one before it; its SQL
// never changes.
//
// The snapshot is merged as data from the three committed ones: where the two
// sides split, and each side's. It is never made from the schema code, so a
// column that lost its migration still shows up in `npm run db:check`.
//
// Everything is read from commits and worked out before the first file is
// written, so when it stops (Stop, with the reason) nothing has changed.
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { migrationName } from "./check-migration-order.mjs";
import { mainRef } from "./main-base.mjs";

const JOURNAL = "drizzle/meta/_journal.json";
const SNAPSHOT = /^drizzle\/meta\/(\d+)_snapshot\.json$/;
const SQL = /^drizzle\/[^/]+\.sql$/;

// A reason not to touch anything.
export class Stop extends Error {}

const run = (args, cwd, input) =>
  execFileSync("git", args, { cwd, input, encoding: "utf8", stdio: ["pipe", "pipe", "ignore"], maxBuffer: 1 << 28 });
const git = (args, cwd) => run(args, cwd).trim();
const lines = (text) => text.split("\n").filter(Boolean);
const attempt = (args, cwd) => {
  try {
    return git(args, cwd);
  } catch {
    return null;
  }
};
const text = (value) => JSON.stringify(value, null, 2);
const quote = (names) => names.join(", ");

// ---- One side: its list, the ids of its SQL files and its newest snapshot.

export function readSide(commit, label, cwd = ".") {
  const blobs = new Map(
    lines(git(["ls-tree", "-r", commit, "--", "drizzle/"], cwd)).map((line) => {
      const [info, path] = line.split("\t");
      return [path, info.split(" ")[2]];
    }),
  );
  let journal;
  try {
    journal = JSON.parse(run(["cat-file", "blob", blobs.get(JOURNAL)], cwd));
    if (!journal.entries.every((entry) => typeof entry.tag === "string" && typeof entry.when === "number")) throw new Error();
  } catch {
    throw new Stop(`The migration list of ${label} can't be read (${JOURNAL} in ${commit.slice(0, 12)}).`);
  }
  const entries = journal.entries.map((entry) => ({ ...entry, name: migrationName(entry.tag), sql: blobs.get(`drizzle/${entry.tag}.sql`) }));
  const byName = new Map(entries.map((entry) => [entry.name, entry]));
  if (byName.size !== entries.length) {
    const twice = entries.filter((entry) => byName.get(entry.name) !== entry).map((entry) => entry.name);
    throw new Stop(`The migration list of ${label} can't be used: it lists ${quote(twice)} twice.`);
  }
  const lost = entries.filter((entry) => !entry.sql).map((entry) => entry.tag);
  if (lost.length) throw new Stop(`The migration list of ${label} can't be used: ${quote(lost)} has no SQL file.`);
  const newest = [...blobs.keys()].filter((path) => SNAPSHOT.test(path)).sort((a, b) => Number(a.match(SNAPSHOT)[1]) - Number(b.match(SNAPSHOT)[1])).at(-1);
  let snapshot;
  try {
    snapshot = JSON.parse(run(["cat-file", "blob", blobs.get(newest)], cwd));
  } catch {
    throw new Stop(`The snapshot of ${label} can't be read (${newest ?? "drizzle/meta has none"} in ${commit.slice(0, 12)}).`);
  }
  return { commit, label, journal, entries, byName, snapshot };
}

// The SQL of these migrations, read with one git call.
function sqlOf(entries, cwd) {
  const out = execFileSync("git", ["cat-file", "--batch"], { cwd, input: entries.map((entry) => `${entry.sql}\n`).join(""), maxBuffer: 1 << 28 });
  let at = 0;
  return entries.map(() => {
    const start = out.indexOf("\n", at) + 1;
    const size = Number(out.toString("utf8", at, start).trim().split(" ")[2]);
    at = start + size + 1;
    return out.toString("utf8", start, start + size);
  });
}

// ---- What a migration's SQL does, as far as the snapshot and the report need it.

const NAME = String.raw`(?:"?public"?\.)?"?([\w$]+)"?`;
const at = (source) => new RegExp(`^${source}`, "i");
const CREATE_TABLE = at(String.raw`create table (?:if not exists )?${NAME}\s*\(`);
const DROP_TABLE = at(String.raw`drop table (?:if exists )?${NAME}`);
const CREATE_INDEX = at(String.raw`create (?:unique )?index (?:concurrently )?(?:if not exists )?${NAME} on (?:only )?${NAME}`);
const DROP_INDEX = at(String.raw`drop index (?:concurrently )?(?:if exists )?${NAME}`);
const ALTER_TABLE = at(String.raw`alter table (?:if exists )?(?:only )?${NAME} (.*)`);
const OTHER_CHANGES = [
  at(String.raw`(?:insert into|update|delete from|truncate table|truncate) (?:only )?${NAME}`),
  at(String.raw`create (?:or replace )?trigger .*? on ${NAME}`),
];

// The statements of a migration, without comments and with single spaces.
// Text in quotes keeps its semicolons and dashes only as far as this needs it:
// quoted strings are emptied, and a function's body ($$ … $$) is left out.
export function statements(sql) {
  return sql
    .replace(/\$(\w*)\$[\s\S]*?\$\1\$|'(?:[^']|'')*'|--[^\n]*|\/\*[\s\S]*?\*\//g, (found) => (/^['$]/.test(found) ? "''" : " "))
    .split(";")
    .map((statement) => statement.replace(/\s+/g, " ").trim())
    .filter(Boolean);
}

// The parts of a CREATE TABLE's body, split at its own commas.
function tableParts(statement) {
  const parts = [""];
  let depth = 0;
  for (const char of statement.slice(statement.indexOf("("))) {
    if (char === ")") depth -= 1;
    if (depth === 0 && char === ")") break;
    if (depth === 1 && char === ",") parts.push("");
    else if (depth > 0) parts[parts.length - 1] += char;
    if (char === "(") depth += 1;
  }
  return parts.map((part) => part.trim());
}

// What these migrations, in order, leave behind that the schema did not have
// before: "table a", "column a.b", "constraint a.c", "index a.d".
export function additions(sqls) {
  const added = new Set();
  const forget = (test) => added.forEach((item) => test(item) && added.delete(item));
  for (const statement of sqls.flatMap(statements)) {
    let match;
    if ((match = statement.match(CREATE_TABLE))) {
      const table = match[1];
      added.add(`table ${table}`);
      for (const part of tableParts(statement)) {
        const constraint = part.match(/^constraint "?([\w$]+)"?/i);
        const column = part.match(/^"([\w$]+)"/);
        if (constraint) added.add(`constraint ${table}.${constraint[1]}`);
        else if (column) added.add(`column ${table}.${column[1]}`);
      }
    } else if ((match = statement.match(DROP_TABLE))) {
      const table = match[1];
      forget((item) => item === `table ${table}` || item.split(" ")[1].startsWith(`${table}.`));
    } else if ((match = statement.match(CREATE_INDEX))) added.add(`index ${match[2]}.${match[1]}`);
    else if ((match = statement.match(DROP_INDEX))) {
      const index = match[1];
      forget((item) => item.startsWith("index ") && item.endsWith(`.${index}`));
    } else if ((match = statement.match(ALTER_TABLE))) {
      const [, table, change] = match;
      for (const [, verb, kind, name] of change.matchAll(/(?:^|, )(add|drop) (column|constraint) (?:if (?:not )?exists )?"?([\w$]+)"?/gi)) {
        const item = `${kind.toLowerCase()} ${table}.${name}`;
        if (verb.toLowerCase() === "add") added.add(item);
        else added.delete(item);
      }
      const renamed = change.match(/^rename (?:(column|constraint) )?(?:"?([\w$]+)"? )?to "?([\w$]+)"?/i);
      if (renamed) {
        const [, kind, from, to] = renamed;
        for (const item of [...added]) {
          const [sort, path] = item.split(" ");
          const [owner, part] = path.split(".");
          if (owner !== table) continue;
          if (!from) added.add(part ? `${sort} ${to}.${part}` : `table ${to}`);
          else if (part === from && sort === (kind ?? "column").toLowerCase()) added.add(`${sort} ${table}.${to}`);
          else continue;
          added.delete(item);
        }
      }
    }
  }
  return [...added];
}

// Every table these migrations change.
export function touchedTables(sqls) {
  const tables = new Set();
  for (const statement of sqls.flatMap(statements)) {
    const index = statement.match(CREATE_INDEX);
    if (index) tables.add(index[2]);
    // A statement can start with its helper queries (WITH … UPDATE …).
    const change = statement.replace(/^with .*?\) (?=insert into|update|delete from)/i, "");
    for (const pattern of [CREATE_TABLE, DROP_TABLE, ALTER_TABLE, ...OTHER_CHANGES]) {
      const match = change.match(pattern);
      if (match) tables.add(match[1]);
    }
  }
  return tables;
}

function has(snapshot, item) {
  const [kind, path] = item.split(" ");
  const [name, part] = path.split(".");
  const table = snapshot.tables[`public.${name}`];
  if (!table || kind === "table") return Boolean(table);
  const holders = {
    column: ["columns"],
    index: ["indexes"],
    constraint: ["foreignKeys", "compositePrimaryKeys", "uniqueConstraints", "checkConstraints"],
  }[kind];
  return holders.some((holder) => Object.hasOwn(table[holder] ?? {}, part));
}

// ---- The merge.

const without = (object, ...keys) => Object.fromEntries(Object.entries(object).filter(([key]) => !keys.includes(key)));
const schemaOf = (side) => without(side.snapshot, "id", "prevId");

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

// Three versions of a value as one. `conflicts` collects the paths both sides
// changed in different ways.
export function mergeData(base, ours, theirs, conflicts, path = []) {
  if (isDeepStrictEqual(ours, theirs) || isDeepStrictEqual(base, theirs)) return ours;
  if (isDeepStrictEqual(base, ours)) return theirs;
  if (!isObject(ours) || !isObject(theirs) || (base !== undefined && !isObject(base))) {
    conflicts.push(path.join(" › "));
    return ours;
  }
  const merged = {};
  for (const key of new Set([...Object.keys(ours), ...Object.keys(theirs)])) {
    const value = mergeData(base?.[key], ours[key], theirs[key], conflicts, [...path, key]);
    if (value !== undefined) merged[key] = value;
  }
  return merged;
}

// `main`'s list as the newest of the two sides knows it.
function mainSide(sides, cwd, ref) {
  if (!ref) throw new Stop("main can't be found (neither origin/main nor main). Run git fetch origin main first.");
  const known = sides.map((side) => {
    const commit = attempt(["merge-base", side.commit, ref], cwd);
    if (!commit) throw new Stop(`Where ${side.label} left ${ref} can't be found. Fetch the full history first (git fetch --unshallow origin).`);
    return readSide(commit, `main (${commit.slice(0, 12)})`, cwd);
  });
  return known[1].entries.length > known[0].entries.length ? known[1] : known[0];
}

// The list and the snapshot for a merge of `other` into `head` (two commits),
// read from commits alone. `ref` is main.
export function plan(headCommit, otherCommit, cwd = ".", ref = mainRef(cwd)) {
  const head = readSide(headCommit, "HEAD's side", cwd);
  const other = readSide(otherCommit, "the other side", cwd);
  const main = mainSide([head, other], cwd, ref);
  const splits = lines(attempt(["merge-base", "--all", headCommit, otherCommit], cwd) ?? "");
  if (!splits.length) throw new Stop("The two sides have no common commit here. Fetch the full history first (git fetch --unshallow origin).");
  const bases = splits.map((commit) => readSide(commit, `the common commit ${commit.slice(0, 12)}`, cwd));

  for (const entry of [...main.entries, ...head.entries]) {
    const differs = [head, other].find((side) => side.byName.has(entry.name) && side.byName.get(entry.name).sql !== entry.sql);
    if (differs) throw new Stop(`${entry.name} has different SQL on the two sides (${entry.tag} and ${differs.byName.get(entry.name).tag} of ${differs.label}).`);
  }
  for (const [side, against] of [[head, other], [other, head]]) {
    const dropped = bases[0].entries.filter((entry) => !side.byName.has(entry.name) && (against.byName.has(entry.name) || main.byName.has(entry.name)));
    if (dropped.length) throw new Stop(`${side.label} no longer has ${quote(dropped.map((entry) => entry.tag))}, which it had when the two sides split.`);
  }

  // What each side's own migrations add must be in that side's snapshot, or the
  // merged one would lack it too.
  [head, other].forEach((side) => {
    const own = side.entries.filter((entry) => !main.byName.has(entry.name) || !bases[0].byName.has(entry.name));
    const lacks = additions(sqlOf(own, cwd)).filter((item) => !has(side.snapshot, item));
    if (lacks.length) throw new Stop(`The snapshot of ${side.label} lacks what its own migrations add: ${quote(lacks)}.`);
  });

  const own = [head, other].map((side) => side.entries.filter((entry) => !main.byName.has(entry.name)));
  const queue = [...own[0], ...own[1].filter((entry) => !head.byName.has(entry.name))];
  const list = [...main.entries];
  for (const entry of queue) {
    const last = list.at(-1);
    const number = Number(entry.tag.match(/^\d+/)[0]);
    const before = last ? Number(last.tag.match(/^\d+/)[0]) : -1;
    if (number > before && entry.when > (last?.when ?? 0)) list.push(entry);
    else {
      const tag = `${String(before + 1).padStart(4, "0")}_${entry.name}`;
      list.push({ ...entry, idx: before + 1, tag, when: Math.max(entry.when, (last?.when ?? 0) + 1) });
    }
  }
  // A migration the two sides list under different numbers moved for one of them.
  const moved = [];
  for (const entry of list)
    for (const side of [head, other]) {
      const was = side.byName.get(entry.name);
      if (was && was.tag !== entry.tag && !moved.some((move) => move.from === was.tag && move.to === entry.tag)) moved.push({ from: was.tag, to: entry.tag });
    }

  const results = bases.map((base) => {
    const conflicts = [];
    return { schema: mergeData(schemaOf(base), schemaOf(head), schemaOf(other), conflicts), conflicts };
  });
  if (results[0].conflicts.length)
    throw new Stop(`Both sides changed the same thing in the schema in different ways: ${quote(results[0].conflicts)}.`);
  if (results.some((result) => result.conflicts.length || !isDeepStrictEqual(result.schema, results[0].schema)))
    throw new Stop("The two sides have more than one common commit, and the snapshot depends on which one is used.");
  // The id of the side whose migration is last; before it comes the other side's.
  const last = list.at(-1);
  const newest = other.byName.has(last.name) && !(head.byName.has(last.name) && head.entries.at(-1).name === last.name) ? other : head;
  const older = newest === other ? head : other;
  const chained = older.entries.some((entry) => !newest.byName.has(entry.name));
  const snapshot = { id: newest.snapshot.id, prevId: chained ? older.snapshot.id : newest.snapshot.prevId, ...results[0].schema };

  const onlyIn = (side, against) => side.entries.filter((entry) => !against.byName.has(entry.name) && !bases[0].byName.has(entry.name));
  const tables = [onlyIn(head, other), onlyIn(other, head)].map((entries) => touchedTables(sqlOf(entries, cwd)));
  return {
    main: main.commit,
    sides: [head, other],
    list,
    moved,
    sharedTables: [...tables[0]].filter((table) => tables[1].has(table)).sort(),
    journal: { ...head.journal, entries: list.map((entry) => without(entry, "name", "sql")) },
    snapshot,
    snapshotPath: `drizzle/meta/${last.tag.match(/^\d+/)[0]}_snapshot.json`,
  };
}

// ---- The working folder.

// The two sides to put together: the merge in progress, else the parents of the
// newest merge the branch made since it left main.
export function sidesOf(cwd = ".") {
  const head = git(["rev-parse", "HEAD"], cwd);
  const merging = attempt(["rev-parse", "--verify", "--quiet", "MERGE_HEAD"], cwd);
  if (merging) {
    if (merging.includes("\n")) throw new Stop("This merge brings in more than one branch at once.");
    return { head, other: merging, merging: true, merge: null };
  }
  const ref = mainRef(cwd);
  if (!ref) throw new Stop("main can't be found (neither origin/main nor main). Run git fetch origin main first.");
  const merge = git(["rev-list", "--first-parent", "--merges", "--max-count=1", "HEAD", `^${ref}`], cwd);
  if (!merge) throw new Stop("There is no merge to repair: none is in progress, and the branch has made none since it left main.");
  const parents = git(["show", "--no-patch", "--format=%P", merge], cwd).split(" ");
  if (parents.length !== 2) throw new Stop(`The newest merge, ${merge.slice(0, 12)}, brings in more than one branch at once.`);
  return { head: parents[0], other: parents[1], merging: false, merge };
}

// Stops when the working folder holds something this would lose.
function checkFolder(cwd, { sides }, { merging, merge }) {
  const unmerged = [...new Set(lines(git(["diff", "--name-only", "--diff-filter=U"], cwd)))];
  const elsewhere = unmerged.filter((path) => !path.startsWith("drizzle/"));
  if (elsewhere.length) throw new Stop(`Files outside drizzle/ still have conflicts: ${quote(elsewhere)}. Solve them first.`);
  const paths = readdirSync(join(cwd, "drizzle")).filter((file) => file.endsWith(".sql")).map((file) => `drizzle/${file}`);
  const ids = paths.length ? lines(run(["hash-object", "--stdin-paths"], cwd, paths.join("\n"))) : [];
  if (merge) {
    const names = new Set(paths.map((path) => migrationName(path.slice("drizzle/".length))));
    const removed = lines(git(["ls-tree", "--name-only", merge, "drizzle/"], cwd)).filter((path) => SQL.test(path) && !names.has(migrationName(path.slice("drizzle/".length))));
    if (removed.length) throw new Stop(`${quote(removed)} was removed after the merge, and this would bring it back. Renumber by hand.`);
  }
  paths.forEach((path, index) => {
    const tag = path.slice("drizzle/".length, -".sql".length);
    const known = sides.map((side) => side.byName.get(migrationName(tag))).find(Boolean);
    if (!known)
      throw new Stop(
        merging
          ? `${path} is on neither side of the merge. Finish the merge without it, then add it again.`
          : `${path} was added after the merge. Take it out, run this again, then add it again.`,
      );
    if (known.sql !== ids[index] && !unmerged.includes(path))
      throw new Stop(`${path} is not the SQL either side of the merge has. Put its change into a new migration, or renumber by hand.`);
  });
}

// Every line the branch added that names a moved migration by its old number:
// the old tag, a start of it, or the number alone.
export function staleMentions(from, moved, cwd = ".") {
  if (!moved.length) return [];
  const found = [];
  let file = "";
  let line = 0;
  for (const text of git(["-c", "core.quotePath=false", "diff", "--no-color", "--no-ext-diff", "--no-prefix", "-U0", from, "--", ".", ":(exclude)drizzle/meta"], cwd).split("\n")) {
    if (text.startsWith("+++ ")) file = text.slice(4).replace(/\t$/, "");
    else if (text.startsWith("@@")) line = Number(text.match(/\+(\d+)/)[1]);
    else if (text.startsWith("+")) {
      const names = (match) => moved.some(({ from: old }) => old.startsWith(match[0]));
      const hit = [...text.matchAll(/(?<!\w)\d{4}(?:_\w*)?(?!\w)/g)].find(names);
      if (hit) found.push(`${file}:${line}: ${text.slice(Math.max(1, hit.index - 60), hit.index + 100).trim()}`);
      line += 1;
    }
  }
  return found;
}

// Does the whole job in `cwd`; returns what it did for the report.
export function renumber(cwd = ".") {
  const sides = sidesOf(cwd);
  const { merging } = sides;
  const result = plan(sides.head, sides.other, cwd);
  checkFolder(cwd, result, sides);

  const sql = sqlOf(result.list, cwd);
  const wanted = new Map([
    ...result.list.map((entry, index) => [`drizzle/${entry.tag}.sql`, sql[index]]),
    [JOURNAL, text(result.journal)],
    [result.snapshotPath, text(result.snapshot)],
  ]);
  const present = [...readdirSync(join(cwd, "drizzle")).map((file) => `drizzle/${file}`), ...readdirSync(join(cwd, "drizzle/meta")).map((file) => `drizzle/meta/${file}`)];
  const same = (path, value) => existsSync(join(cwd, path)) && readFileSync(join(cwd, path), "utf8").replaceAll("\r\n", "\n") === value.replaceAll("\r\n", "\n");
  const gone = present.filter((path) => (SQL.test(path) || SNAPSHOT.test(path)) && !wanted.has(path));
  const write = [...wanted].filter(([path, value]) => !same(path, value));
  const unmerged = lines(git(["diff", "--name-only", "--diff-filter=U"], cwd));
  for (const path of gone) rmSync(join(cwd, path));
  for (const [path, value] of write) writeFileSync(join(cwd, path), value);
  const changed = gone.length > 0 || write.length > 0 || unmerged.length > 0;
  if (changed) git(["add", "--all", "--", "drizzle"], cwd);
  return { ...result, merging, changed, mentions: staleMentions(result.main, result.moved, cwd) };
}

export function report({ changed, merging, moved, mentions, sharedTables, list }) {
  const out = [];
  if (!changed) out.push("Nothing to change: the migration list is already in order.");
  else out.push(`The migration list has ${list.length} entries and ends with ${list.at(-1).tag}. drizzle/ is staged.`);
  if (moved.length) out.push("", "Renumbered:", ...moved.map(({ from, to }) => `  ${from} -> ${to}`));
  if (mentions.length) out.push("", "Lines of the branch that name one by its old number; correct them:", ...mentions.map((line) => `  ${line}`));
  if (sharedTables.length) out.push("", `New migrations of both sides change ${quote(sharedTables)}: check that they work one after the other.`);
  if (changed)
    out.push("", merging ? "Next: commit the merge, then run npm run db:check." : "Next: commit this as a commit of its own, then run npm run db:check.");
  return out.join("\n");
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  try {
    console.log(report(renumber(git(["rev-parse", "--show-toplevel"], "."))));
  } catch (error) {
    if (!(error instanceof Stop)) throw error;
    console.error(`Nothing was changed. ${error.message}\nRenumbering by hand: .claude/skills/combine-prs/SKILL.md, "Renumber clashing migrations".`);
    process.exitCode = 1;
  }
}

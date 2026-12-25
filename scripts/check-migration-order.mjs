// Fails when the migration list (drizzle/meta/_journal.json) would not do in
// production what it does here:
// - a migration added on this branch is not newer than the last one on main.
//   Drizzle's migrator skips any migration whose journal `when` is not later
//   than the last one applied, so production would silently never run it;
// - an entry of main was changed, moved or left out;
// - a migration is listed twice (the same name after the number);
// - an entry has no SQL file, or a SQL file has no entry.
//
// Usage: node scripts/check-migration-order.mjs
//   compares the list with the one of main that scripts/main-base.mjs finds.
//   Without a main to compare with, only the last two rules are checked (in
//   GitHub Actions that is an error).
import { readdirSync, readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { fileAt, mainBase } from "./main-base.mjs";

const JOURNAL = "drizzle/meta/_journal.json";
const RENUMBER = "Merge main and run npm run db:renumber";

// A migration's name without its number: it stays when the number changes.
export const migrationName = (tag) => tag.replace(/^\d+_/, "");

// One message per entry listed twice, without its SQL file, or missing for a file.
// `files` are the names of the SQL files in drizzle/.
export function brokenEntries(head, files) {
  const problems = [];
  const seen = new Map();
  const present = new Set(files);
  for (const { tag } of head.entries) {
    const name = migrationName(tag);
    if (seen.has(name))
      problems.push(`${tag}: listed twice (also as ${seen.get(name)}). Keep one entry and one SQL file.`);
    else seen.set(name, tag);
    if (!present.has(`${tag}.sql`)) problems.push(`${tag}: the journal lists it, but drizzle/${tag}.sql does not exist.`);
  }
  const tags = new Set(head.entries.map((entry) => entry.tag));
  for (const file of files)
    if (!tags.has(file.replace(/\.sql$/, ""))) problems.push(`${file}: drizzle/ has this file, but the journal does not list it.`);
  return problems;
}

// One message per entry of main that this list changed, moved or left out.
export function changedMainEntries(base, head) {
  const problems = [];
  base.entries.forEach((entry, position) => {
    const at = head.entries.findIndex((other) => other.tag === entry.tag);
    const found = head.entries[at];
    if (!found) {
      const renamed = head.entries.find((other) => migrationName(other.tag) === migrationName(entry.tag));
      problems.push(`${entry.tag}: main has this migration, and the journal ${renamed ? `lists it as ${renamed.tag}` : "left it out"}. ${RENUMBER}.`);
    } else if (at !== position) problems.push(`${entry.tag}: moved from place ${position} to place ${at}; main's entries keep their place. ${RENUMBER}.`);
    else {
      const fields = [...new Set([...Object.keys(entry), ...Object.keys(found)])].filter((key) => entry[key] !== found[key]);
      if (fields.length)
        problems.push(`${entry.tag}: changed since main (${fields.map((key) => `"${key}" was ${entry[key]}, is ${found[key]}`).join("; ")}). ${RENUMBER}.`);
    }
  });
  return problems;
}

// One message per new entry that would be skipped or applied out of order.
export function outOfOrderMigrations(base, head) {
  const known = new Set(base.entries.map((entry) => migrationName(entry.tag)));
  const latest = Math.max(0, ...base.entries.map((entry) => entry.when));
  const problems = [];
  let previous = latest;
  for (const entry of head.entries.filter((e) => !known.has(migrationName(e.tag)))) {
    if (entry.when <= previous)
      problems.push(
        `${entry.tag}: journal "when" ${entry.when} is not later than ${previous}` +
          (previous === latest ? " (the last migration on main)" : "") +
          `. ${RENUMBER}.`,
      );
    previous = Math.max(previous, entry.when);
  }
  return problems;
}

export const migrationProblems = (base, head, files) => [
  ...brokenEntries(head, files),
  ...(base ? [...changedMainEntries(base, head), ...outOfOrderMigrations(base, head)] : []),
];

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  try {
    const head = JSON.parse(readFileSync(JOURNAL, "utf8"));
    const files = readdirSync("drizzle").filter((file) => file.endsWith(".sql"));
    const commit = mainBase("Migration order");
    const problems = migrationProblems(commit ? JSON.parse(fileAt(commit, JOURNAL)) : null, head, files);
    if (problems.length) {
      console.error("The migration list is wrong:\n" + problems.join("\n"));
      process.exitCode = 1;
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

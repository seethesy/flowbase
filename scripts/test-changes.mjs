// What a pull request takes away from the checks: the tests it removes, the
// tests it newly skips or marks `fixme`, `todo` or `only`, and the comments it
// adds that switch a lint or type finding off. Read from the changed lines of
// the diff alone: no suite is run or listed. It informs a reviewer and never
// fails a run.
//
// CLI (CI's `changes` job, on a pull request): reads BASE_SHA and HEAD_SHA,
// compares the head with where the branch left the base, and prints the
// section for the run summary. It exits 0 whatever happens.
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

const CODE = /\.(?:[cm]?[jt]sx?|css)$/;
const TEST_FILE = /^tests\/.*\.[cm]?[jt]sx?$/;
// `test(`, `it(` and `databaseTest(`, with the marks and tables a test may carry.
const TEST = /^\s*(?:test|it|databaseTest)((?:\.(?:skip|fixme|todo|only|fail|concurrent|sequential|each|for|skipIf|runIf))*)\s*\(/;
const TABLE = /\.(?:each|for|skipIf|runIf)$/;
const MARK = /\b(?:test|it|describe|databaseTest)(?:\.\w+)*\.(?:skip|skipIf|fixme|todo|only)\s*\(/;
const DISABLE = /(?:\/\/|\/\*)\s*(?:eslint-disable(?:-next-line|-line)?|oxlint-disable(?:-next-line|-line)?|@ts-expect-error|@ts-ignore|@ts-nocheck)\b/;
const HUNK = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;
// The most rows one list shows.
const MOST = 40;

// Whether the match sits inside a string (a fixture in a test), not in code.
const inString = (text, match) => ['"', "'", "`"].some((quote) => text.slice(0, match.index).split(quote).length % 2 === 0);
const found = (pattern, text) => {
  const match = pattern.exec(text);
  return Boolean(match) && !inString(text, match);
};

const file = (name) => (name === "/dev/null" ? null : name.replace(/^"|"$/g, "").replace(/^[ab]\//, ""));

// The lines a unified diff removes and adds, each with its file and line number.
export function changedLines(diff) {
  const removed = [];
  const added = [];
  let from = null;
  let to = null;
  let [oldLine, newLine, oldLeft, newLeft] = [0, 0, 0, 0];
  for (const line of diff.split("\n")) {
    if (oldLeft > 0 || newLeft > 0) {
      if (line.startsWith("-")) {
        removed.push({ file: from ?? to, line: oldLine++, text: line.slice(1) });
        oldLeft--;
      } else if (line.startsWith("+")) {
        added.push({ file: to ?? from, line: newLine++, text: line.slice(1) });
        newLeft--;
      } else if (!line.startsWith("\\")) {
        oldLine++;
        newLine++;
        oldLeft--;
        newLeft--;
      }
      continue;
    }
    const hunk = HUNK.exec(line);
    if (hunk) [oldLine, oldLeft, newLine, newLeft] = [Number(hunk[1]), Number(hunk[2] ?? 1), Number(hunk[3]), Number(hunk[4] ?? 1)];
    else if (line.startsWith("--- ")) from = file(line.slice(4));
    else if (line.startsWith("+++ ")) to = file(line.slice(4));
  }
  return { removed, added };
}

// The name of the test a line declares, or null when it declares none
// (`test.skip(isMobile, "…")` inside a test is a condition, not a test).
export function testName(line) {
  const head = TEST.exec(line);
  if (!head) return null;
  let rest = line.slice(head[0].length);
  if (TABLE.test(head[1])) {
    // `it.each([…])("name %s", …)`: the name follows the table.
    const after = /\)\s*\(\s*(?=["'`])/.exec(rest);
    if (!after) return null;
    rest = rest.slice(after.index + after[0].length);
  }
  const name = /^\s*(["'`])((?:\\.|(?!\1).)*)\1/.exec(rest);
  return name ? name[2] : null;
}

export function testChanges(diff) {
  const { removed, added } = changedLines(diff);
  const tests = (list) =>
    list.flatMap((one) => {
      const name = TEST_FILE.test(one.file) ? testName(one.text) : null;
      return name === null ? [] : [{ ...one, name }];
    });
  // A test whose line only changed (its indentation, a mark, its arguments) is
  // neither removed nor added.
  const key = (one) => `${one.file}\n${one.name}`;
  const without = (list, others) => {
    const left = new Map();
    for (const other of others) left.set(key(other), (left.get(key(other)) ?? 0) + 1);
    return list.filter((one) => {
      const count = left.get(key(one)) ?? 0;
      if (count) left.set(key(one), count - 1);
      return !count;
    });
  };
  const [gone, came] = [tests(removed), tests(added)];
  // A line that only moved, was indented or gained its reason adds nothing.
  const line = (one) => `${one.file}\n${one.text.trim().replace(/\s+--\s.*$/, "")}`;
  const before = new Set(removed.map(line));
  const fresh = added.filter((one) => CODE.test(one.file) && !before.has(line(one)));
  return {
    removedTests: without(gone, came),
    addedTests: without(came, gone).length,
    marked: fresh.filter((one) => TEST_FILE.test(one.file) && found(MARK, one.text)),
    disabled: fresh.filter((one) => found(DISABLE, one.text)),
  };
}

const shown = (text) => {
  const line = text.trim().replace(/`/g, "'");
  return `\`${line.length > 160 ? `${line.slice(0, 159)}…` : line}\``;
};

// The section of the run summary: one line when there is nothing to list.
export function changesSummary({ removedTests, addedTests, marked, disabled }) {
  const added = `${addedTests} ${addedTests === 1 ? "test" : "tests"} added`;
  if (!removedTests.length && !marked.length && !disabled.length) return `**Tests and checks taken away:** none. No test removed or newly skipped, no disable comment added (${added}).`;
  const part = (heading, list, row) =>
    list.length ? [`- ${heading}:`, ...list.slice(0, MOST).map((one) => `  - ${row(one)}`), ...(list.length > MOST ? [`  - and ${list.length - MOST} more`] : [])] : [];
  return [
    "### Tests and checks this pull request takes away",
    "",
    "Read from the changed lines, for the reviewer. It never fails the run; the pull request's description gives the reason for each.",
    "",
    ...(removedTests.length ? [] : [`- No test removed (${added}).`]),
    ...part(`Tests removed: ${removedTests.length} (${added})`, removedTests, (one) => `\`${one.file}\`: ${shown(one.name)}`),
    ...part(`Newly skipped or marked fixme, todo or only: ${marked.length}`, marked, (one) => `\`${one.file}:${one.line}\`: ${shown(one.text)}`),
    ...part(`Disable comments added: ${disabled.length}`, disabled, (one) => `\`${one.file}:${one.line}\`: ${shown(one.text)}`),
  ].join("\n");
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const { BASE_SHA, HEAD_SHA } = process.env;
  try {
    const diff = execFileSync("git", ["diff", "--unified=0", "--no-color", `${BASE_SHA}...${HEAD_SHA}`], { encoding: "utf8", maxBuffer: 512 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"] });
    console.log(`\n${changesSummary(testChanges(diff))}`);
  } catch (error) {
    console.log(`\n**Tests and checks taken away:** not read (${error instanceof Error ? error.message.split("\n")[0] : "the diff could not be read"}).`);
  }
}

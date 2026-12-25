// The one notice about `main`'s CI, a GitHub issue that says what is wrong
// and closes itself.
//
// The notice has parts, each kept between its own markers in the issue's body:
//   red         the full suite failed: what failed, with file, line and error
//   advisories  high or critical advisories are open in the production
//               dependencies, or an allowlist entry has run out: how many and
//               how serious, never which package (scripts/check-audit.mjs)
//   slow        a job of a green run used more than 75% of its time limit
// A run on `main` (after a merge or started by hand) sets, keeps or removes
// each part: `red` goes when the next full run passes, `advisories` when an
// audit that got its answer finds nothing, `slow` when every job is under 65%. The notice opens with its first part, is updated instead of
// repeated, and closes when no part is left. Its title says whether `main` is
// red. A part whose answer is missing (the run could not tell) stays as it is,
// and without the list of open issues nothing is changed at all.
//
// A browser test that failed and then passed its second look
// (scripts/ci-result.mjs) gets an issue of its own, on `main` and in a
// Release's own run: with its name, file, line, error and run. A second time
// adds a comment to the open issue. The pull request that repairs the test or
// the app closes it.
//
// CLI (the `notice` job): node scripts/ci-notice.mjs
// reads RESULT (the `ci-ok` job's `result` output), CI_OK (that job's result),
// AUDIT (the `static` job's `audit` output), REF, REPO and RUN_URL.
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { auditText } from "./check-audit.mjs";

export const MARKER = "<!-- ci-notice -->";
export const TITLE = { red: "CI notice: main is red", green: "CI notice: main is green" };
// The parts, in the order the notice shows them.
export const PARTS = ["red", "advisories", "slow"];
export const UNSTEADY = "Unsteady browser test: ";

const start = (name) => `<!-- part:${name} -->`;
const end = (name) => `<!-- /part:${name} -->`;
const short = (sha) => (sha ?? "").slice(0, 7);
const sentence = (text) => `${text[0].toUpperCase()}${text.slice(1)}.`;

// The parts in a notice's body, by name.
export function readParts(body) {
  const parts = new Map();
  for (const name of PARTS) {
    const from = body.indexOf(start(name));
    const to = body.indexOf(end(name));
    if (from >= 0 && to > from) parts.set(name, body.slice(from + start(name).length, to).trim());
  }
  return parts;
}

export function writeBody(parts) {
  const red = parts.has("red");
  const out = [
    MARKER,
    red
      ? "**`main` is red.** Production moves only when the Release workflow runs, and Release refuses while `main` is red."
      : "**`main` is green.** CI has something to report all the same.",
    "",
    "CI keeps this issue up to date and closes it when nothing is left to report.",
  ];
  for (const name of PARTS) if (parts.has(name)) out.push("", start(name), parts.get(name), end(name));
  return `${out.join("\n")}\n`;
}

export const unsteadyLine = (test) => `\`${test.spec}:${test.line}\` › ${test.title}${test.error ? ` — ${test.error}` : ""}`;

// What failed in a red run: each failed job with its step and, per failure,
// file, line, test and error.
export function redPart(result) {
  const out = ["### The full suite failed", "", `Run: ${result.url} at \`${short(result.sha)}\`. ${sentence(result.reason)}`, ""];
  for (const job of result.failures) {
    out.push(`- \`${job.name}\`${job.step ? ` (${job.step})` : ""}`);
    for (const failure of job.failures) out.push(`  - \`${failure.where}\`${failure.test ? ` ${failure.test}` : ""}${failure.error ? ` — ${failure.error}` : ""}`);
    for (const row of job.log ?? []) out.push(`  - log: ${row}`);
  }
  if (result.steadied.length)
    out.push("", "Failed first and passed in the second look:", ...result.steadied.map((test) => `- ${unsteadyLine(test)}`));
  return out.join("\n");
}

export function slowPart(result) {
  return [
    "### Jobs near their time limit",
    "",
    `In the run ${result.url}, these jobs used more than 75% of their time limit. This part goes when every job of a green run is under 65%.`,
    "",
    ...result.slow.jobs.map((job) => `- \`${job.name}\`: ${job.minutes} of ${job.limit} minutes (${Math.round((job.minutes / job.limit) * 100)}%)`),
  ].join("\n");
}

// Counts and severity only: the notice is a public page, and the packages are
// named in the log of the run's `static` job.
export function advisoriesPart(audit, { url }) {
  return ["### Open advisories", "", `${auditText(audit)} The packages are named in the log of the \`static\` job of the run ${url}. This part goes when an audit finds nothing.`].join("\n");
}

// What one run on `main` does to each part: text sets it, null removes it,
// undefined leaves it as it is. `audit` is the state the dependency audit
// left ({ answered, open, … }); without an answer its part stays as it is.
export function noticeUpdates(result, audit) {
  return {
    red: result.ok ? null : redPart(result),
    advisories: !audit?.answered ? undefined : audit.open ? advisoriesPart(audit, result) : null,
    slow: result.slow.action === "set" ? slowPart(result) : result.slow.action === "remove" ? null : undefined,
  };
}

// The notice after these updates. `existing` is the open notice ({ title,
// body }) or null.
export function nextNotice(existing, updates) {
  const parts = existing ? readParts(existing.body) : new Map();
  for (const [name, text] of Object.entries(updates)) {
    if (text === undefined) continue;
    if (text === null) parts.delete(name);
    else parts.set(name, text);
  }
  if (!parts.size) return { action: existing ? "close" : "none" };
  const title = parts.has("red") ? TITLE.red : TITLE.green;
  const body = writeBody(parts);
  if (!existing) return { action: "create", title, body };
  return existing.title === title && existing.body === body ? { action: "none" } : { action: "update", title, body };
}

// Opens, updates or closes the notice. `github` is the access to the
// repository's issues: openIssues(), create({ title, body }), update(number,
// fields) and comment(number, body). openIssues throws when GitHub gives no
// answer, and then nothing is changed.
export function applyNotice(github, updates, { url }) {
  const existing = github.openIssues().find((issue) => issue.body?.includes(MARKER)) ?? null;
  const next = nextNotice(existing, updates);
  if (next.action === "create") github.create({ title: next.title, body: next.body });
  if (next.action === "update") github.update(existing.number, { title: next.title, body: next.body });
  if (next.action === "close") {
    github.comment(existing.number, `Nothing is left to report after the run ${url}.`);
    github.update(existing.number, { state: "closed" });
  }
  return next.action;
}

export const unsteadyTitle = (test) => {
  const title = `${UNSTEADY}${test.spec.replace(/^tests\/e2e\//, "")} › ${test.title}`;
  return title.length > 240 ? `${title.slice(0, 239)}…` : title;
};

// One issue per test that failed and then passed its second look; a comment
// when its issue is already open.
export function reportUnsteady(github, tests, { url, sha }) {
  if (!tests.length) return [];
  const open = github.openIssues();
  return tests.map((test) => {
    const title = unsteadyTitle(test);
    const existing = open.find((issue) => issue.title === title);
    if (existing) {
      github.comment(existing.number, `Again in the run ${url} at \`${short(sha)}\`: \`${test.spec}:${test.line}\`${test.error ? ` — ${test.error}` : ""}`);
      return { title, action: "comment" };
    }
    github.create({
      title,
      body: [
        "This browser test failed in a full run and passed when its spec file ran once more on a fresh machine. It is unsteady until the test or the app is repaired; the pull request that repairs it closes this issue.",
        "",
        `- Test: ${test.title}`,
        `- File: \`${test.spec}:${test.line}\``,
        `- Error: ${test.error || "none recorded"}`,
        `- Run: ${url} at \`${short(sha)}\``,
        "",
        "The run's `browser-failure-artifacts` hold the trace of the failed attempt.",
      ].join("\n"),
    });
    return { title, action: "create" };
  });
}

// The repository's issues through `gh api`.
export function githubIssues(repo, owner) {
  const gh = (args) => execFileSync("gh", ["api", ...args], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  return {
    openIssues() {
      const issues = [];
      for (let page = 1; ; page++) {
        const batch = JSON.parse(gh([`repos/${repo}/issues?state=open&per_page=100&page=${page}`]));
        issues.push(...batch.filter((issue) => !issue.pull_request));
        if (batch.length < 100) return issues;
      }
    },
    create: ({ title, body }) => gh(["-X", "POST", `repos/${repo}/issues`, "-f", `title=${title}`, "-f", `body=${body}`, "-f", `assignees[]=${owner}`]),
    update: (number, fields) => gh(["-X", "PATCH", `repos/${repo}/issues/${number}`, ...Object.entries(fields).flatMap(([key, value]) => ["-f", `${key}=${value}`])]),
    comment: (number, body) => gh(["-X", "POST", `repos/${repo}/issues/${number}/comments`, "-f", `body=${body}`]),
  };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const { RESULT, CI_OK, AUDIT, REF, REPO, RUN_URL } = process.env;
  const github = githubIssues(REPO, REPO.split("/")[0]);
  // `ci-ok` failed before it could say why: the run is red all the same.
  const result = RESULT
    ? JSON.parse(RESULT)
    : { ok: CI_OK === "success", url: RUN_URL, sha: process.env.SHA, reason: "ci-ok gave no result", failures: [], steadied: [], slow: { action: "keep", jobs: [] } };
  for (const done of reportUnsteady(github, result.steadied, result)) console.log(`${done.action}: ${done.title}`);
  const audit = AUDIT ? JSON.parse(AUDIT) : null;
  if (!audit?.answered) console.log("The dependency audit gave no answer in this run: what the notice says about advisories stays as it is.");
  if (REF === "refs/heads/main") console.log(`notice: ${applyNotice(github, noticeUpdates(result, audit), result)}`);
}

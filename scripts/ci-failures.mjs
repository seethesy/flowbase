// A short list of what failed in a CI run, for the `ci-triage`
// subagent (.claude/agents/ci-triage.md) and for Codex, so failed logs, which
// run to thousands of lines, never enter the main agent's conversation.
//
// For each failed job: the failing step, then one entry per failure (test or
// lint/type error) with `file:line`, the test name and the error message. It
// reads the jobs' check-run annotations (Vitest, Playwright, tsc and ESLint
// write them), merging retries of the same test, and falls back to the error
// lines of the job's log when a job has none. A job that GitHub stopped at its
// time limit ends as cancelled with no failed step; only its annotation says
// so, and it is listed with that reason. A job cancelled by hand or by a newer
// run is not a failure. `ci-ok` is left out: it fails only because another job
// did. It is the run's result, though: after a full run it can pass although a
// browser shard failed, when the failed tests passed their second look
// (scripts/ci-result.mjs), and the list says so.
//
// Uses `gh api` only (cloud threads have no `gh run`/`gh pr`).
// CLI: node scripts/ci-failures.mjs --pr <number> | --run <run id> [--repo owner/name]
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

const GENERIC = /^(?:Process completed with exit code \d+\.?|The operation was canceled\.)$/;
const TIME_LIMIT = /exceeded the maximum execution time of ([\w.]+)/;

// The limit ("18m0s") when GitHub stopped the job there, else null.
export function timeLimit(annotations) {
  for (const annotation of annotations) {
    const match = (annotation.message ?? "").match(TIME_LIMIT);
    if (match) return match[1];
  }
  return null;
}

const gh = (path) => JSON.parse(execFileSync("gh", ["api", path], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }));
const ghText = (path) => execFileSync("gh", ["api", path], { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });

const shorten = (text, max = 160) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

// One annotation → { where, test, error } or null for the generic ones.
export function describeAnnotation(annotation) {
  const message = (annotation.message ?? "").replace(/\r/g, "");
  if (annotation.annotation_level !== "failure" || GENERIC.test(message.trim()) || TIME_LIMIT.test(message)) return null;
  const rows = message.split("\n").map((row) => row.trim()).filter(Boolean);
  // Playwright: "N) [desktop] › file:line:col › full test title", then retries.
  const header = rows[0]?.match(/^\d+\) (\[[\w-]+\] › .+)$/);
  const test = header ? header[1] : annotation.title || "";
  const body = rows.filter((row, index) => !(header && index === 0) && !/^Retry #\d+/.test(row) && !/^─+$/.test(row));
  const errorAt = body.findIndex((row) => /(?:^|\b)(?:\w*Error|expect\()/.test(row));
  const pick = errorAt >= 0 ? body.slice(errorAt, errorAt + 5) : body.slice(0, 1);
  const detail = pick.filter((row) => !/^\d+ \|/.test(row) && !/^❯/.test(row) && !/^[-+] (?:Expected|Received)$/.test(row)).slice(0, 3);
  return {
    where: `${annotation.path}:${annotation.start_line}`,
    test: shorten(test, 140),
    error: shorten(detail.join(" — ") || rows[0] || "", 220),
  };
}

// Retries of one test give one entry each; keep the first.
export function failuresFrom(annotations) {
  const seen = new Map();
  for (const annotation of annotations) {
    const failure = describeAnnotation(annotation);
    if (!failure) continue;
    const key = `${failure.where}|${failure.test || failure.error}`;
    if (!seen.has(key)) seen.set(key, failure);
  }
  return [...seen.values()];
}

// Error lines from a raw job log, for a job without annotations.
export function logErrors(log, max = 6) {
  const rows = log
    .split("\n")
    .map((row) => row.replace(/^\d{4}-\d\d-\d\dT[\d:.]+Z\s?/, "").replace(/\r/g, "").trimEnd());
  const hits = rows.filter((row) => /##\[error\]|\berror\b|\bERR!|FAIL\b|✗|failed/i.test(row) && !/Process completed with exit code/.test(row));
  return hits.slice(-max).map((row) => shorten(row.replace("##[error]", "").trim(), 200));
}

// One failed job → { name, step, failures }, or null for a job that did not
// fail: it passed, or was cancelled without reaching its time limit.
export function describeJob(job, annotations) {
  const limit = timeLimit(annotations);
  if (!["failure", "timed_out", "cancelled"].includes(job.conclusion)) return null;
  if (job.conclusion === "cancelled" && !limit) return null;
  const failed = job.steps?.find((candidate) => candidate.conclusion === "failure")?.name;
  const running = job.steps?.find((candidate) => candidate.conclusion === "cancelled")?.name;
  const step = limit
    ? `stopped at its time limit of ${limit}${running ? `, in: ${running}` : ""}`
    : failed ?? (job.conclusion === "timed_out" ? "timed out" : "");
  return { name: job.name, step, limit, failures: failuresFrom(annotations) };
}

export function format(jobs) {
  if (!jobs.length) return "No failed jobs.";
  const out = [];
  for (const job of jobs) {
    out.push(`${job.name}${job.step ? ` (step: ${job.step})` : ""}${job.secondLook ? " [ci-ok passed: the failed tests passed their second look]" : ""}`);
    for (const failure of job.failures) {
      out.push(`- ${failure.where}${failure.test ? ` ${failure.test}` : ""}`);
      if (failure.error) out.push(`    ${failure.error}`);
    }
    for (const row of job.log ?? []) out.push(`  log: ${row}`);
  }
  return out.join("\n");
}

function listJobs({ repo, pr, runId }) {
  if (runId) return gh(`repos/${repo}/actions/runs/${runId}/jobs?filter=latest&per_page=100`).jobs;
  const sha = gh(`repos/${repo}/pulls/${pr}`).head.sha;
  const runs = gh(`repos/${repo}/actions/runs?head_sha=${sha}&per_page=20`).workflow_runs;
  return runs.flatMap((run) => gh(`repos/${repo}/actions/runs/${run.id}/jobs?filter=latest&per_page=100`).jobs);
}

// The failed jobs of these jobs. `annotationsOf(job)` and `logOf(job)` fetch a
// job's annotations and raw log.
export function triageJobs(jobs, { annotationsOf, logOf = () => "" }) {
  const green = new Set(jobs.filter((job) => job.name === "ci-ok" && job.conclusion === "success").map((job) => job.run_id));
  const out = [];
  for (const job of jobs) {
    if (job.name === "ci-ok" || !["failure", "timed_out", "cancelled"].includes(job.conclusion)) continue;
    const described = describeJob(job, annotationsOf(job));
    if (!described) continue;
    const log = described.failures.length || described.limit ? [] : logErrors(logOf(job));
    out.push({ name: described.name, step: described.step, failures: described.failures, log, secondLook: green.has(job.run_id) });
  }
  // The lane first: it ran only the spec files the pull request itself changes.
  return out.sort((a, b) => Number(b.name === "lane") - Number(a.name === "lane"));
}

export function triage({ repo, pr, runId }) {
  return triageJobs(listJobs({ repo, pr, runId }), {
    annotationsOf: (job) => gh(`repos/${repo}/check-runs/${job.id}/annotations?per_page=100`),
    logOf: (job) => ghText(`repos/${repo}/actions/jobs/${job.id}/logs`),
  });
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const args = process.argv.slice(2);
  const value = (flag) => {
    const at = args.indexOf(flag);
    return at >= 0 ? args[at + 1] : undefined;
  };
  const repo = value("--repo") ?? "seethesy/Flowbase";
  const pr = value("--pr");
  const runId = value("--run");
  if (!pr && !runId) {
    console.error("Usage: node scripts/ci-failures.mjs --pr <number> | --run <run id> [--repo owner/name]");
    process.exit(2);
  }
  console.log(format(triage({ repo, pr, runId })));
}

// A short list of what failed in a CI run, for the `ci-triage`
// subagent (.claude/agents/ci-triage.md) and for Codex, so failed logs, which
// run to thousands of lines, never enter the main agent's conversation.
//
// For each failed job: the failing step, then one entry per failure (test or
// lint/type error) with `file:line`, the test name and the error message. It
// reads the jobs' check-run annotations (Vitest, Playwright, tsc and ESLint
// write them), merging retries of the same test, and falls back to the error
// lines of the job's log when a job has none. `ci-ok` is left out: it fails
// only because another job did.
//
// Uses `gh api` only (cloud threads have no `gh run`/`gh pr`).
// CLI: node scripts/ci-failures.mjs --pr <number> | --run <run id> [--repo owner/name]
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

const GENERIC = /^Process completed with exit code \d+\.?$/;

const gh = (path) => JSON.parse(execFileSync("gh", ["api", path], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }));
const ghText = (path) => execFileSync("gh", ["api", path], { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });

const shorten = (text, max = 160) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

// One annotation → { where, test, error } or null for the generic ones.
export function describeAnnotation(annotation) {
  const message = (annotation.message ?? "").replace(/\r/g, "");
  if (annotation.annotation_level !== "failure" || GENERIC.test(message.trim())) return null;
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

export function format(jobs) {
  if (!jobs.length) return "No failed jobs.";
  const out = [];
  for (const job of jobs) {
    out.push(`${job.name}${job.step ? ` (step: ${job.step})` : ""}`);
    for (const failure of job.failures) {
      out.push(`- ${failure.where}${failure.test ? ` ${failure.test}` : ""}`);
      if (failure.error) out.push(`    ${failure.error}`);
    }
    for (const row of job.log ?? []) out.push(`  log: ${row}`);
  }
  return out.join("\n");
}

function failedJobs({ repo, pr, runId }) {
  let jobs;
  if (runId) {
    jobs = gh(`repos/${repo}/actions/runs/${runId}/jobs?filter=latest&per_page=100`).jobs;
  } else {
    const sha = gh(`repos/${repo}/pulls/${pr}`).head.sha;
    const runs = gh(`repos/${repo}/actions/runs?head_sha=${sha}&per_page=20`).workflow_runs;
    jobs = runs.flatMap((run) => gh(`repos/${repo}/actions/runs/${run.id}/jobs?filter=latest&per_page=100`).jobs);
  }
  return jobs.filter((job) => ["failure", "timed_out"].includes(job.conclusion) && job.name !== "ci-ok");
}

export function triage({ repo, pr, runId }) {
  return failedJobs({ repo, pr, runId }).map((job) => {
    const step = job.steps?.find((candidate) => candidate.conclusion === "failure")?.name ?? (job.conclusion === "timed_out" ? "timed out" : "");
    const failures = failuresFrom(gh(`repos/${repo}/check-runs/${job.id}/annotations?per_page=100`));
    const log = failures.length ? [] : logErrors(ghText(`repos/${repo}/actions/jobs/${job.id}/logs`));
    return { name: job.name, step, failures, log };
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

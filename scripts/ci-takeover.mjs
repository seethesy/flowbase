// Lets a push to `main` take over the result of an earlier run that tested the
// same files, instead of testing them again.
//
// A branch must be up to date before it merges, so the commit on `main` holds
// exactly the files the pull request's last run checked out (GitHub's merge of
// the branch into its base). When that run ran every suite whole and passed,
// running them again on `main` says nothing new.
//
// The record: a run that tests every suite whole itself (`whole` in
// scripts/select-tests.mjs) and passes uploads, from its `ci-ok` job, an
// artifact named after the tree it checked out (`full-pass-<tree>`), kept for
// three days. An artifact, because a run on `main` can find it by name through
// GitHub's API; a cache written by a pull request's run cannot be read there.
// Trees are compared, never commit ids: the pull request's merge commit and the
// commit on `main` differ, their trees do not.
//
// The decision (`takeOver`): the newest run with a record for this tree whose
// result may be taken over. A run counts only when all of this is true, read
// from GitHub's own data about the run and not from the record alone:
// - it tested the same tree;
// - it belongs to a branch of this repository, not to a fork (a fork's pull
//   request can change the workflow and upload any artifact);
// - it is a run of this workflow, and not the run that asks;
// - it ran every suite itself: it has `unit`, `db` and `e2e` jobs and none of
//   them was skipped or cancelled, so a run that took a result over is never
//   taken over;
// - its `ci-ok` passed;
// - it finished at most three days ago.
// Anything else, and a lookup that fails, leaves `main` to run every suite.
//
// CLI:
//   node scripts/ci-takeover.mjs record
// (the `ci-ok` job, after the verdict) writes the record to `full-pass/` and
// prints its artifact name as `name=` for $GITHUB_OUTPUT.
//   node scripts/ci-takeover.mjs find
// (the `changes` job, on a push to `main`) prints `run=` for $GITHUB_OUTPUT:
// the run to take over as JSON, or nothing. Reads REPO and RUN_ID.
import { execFileSync } from "node:child_process";
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export const RECORD_PREFIX = "full-pass-";
export const RECORD_DAYS = 3;
export const WORKFLOW = ".github/workflows/ci.yml";
// How many runs with a record for the tree are looked at, newest first.
const MAX_CANDIDATES = 5;

export const recordName = (tree) => `${RECORD_PREFIX}${tree}`;

const SUITE_JOBS = [/^unit$/, /^db \(\d+\)$/, /^e2e \(\d+\)$/];
const NOT_RUN = new Set(["skipped", "cancelled", null, undefined]);

// GitHub's artifact, its run and the run's jobs (latest attempt) → what the
// decision reads.
export function readCandidate(artifact, run, jobs) {
  const ciOk = jobs.find((job) => job.name === "ci-ok");
  return {
    id: run.id,
    url: run.html_url,
    event: run.event,
    branch: run.head_branch,
    tree: artifact.name.startsWith(RECORD_PREFIX) ? artifact.name.slice(RECORD_PREFIX.length) : "",
    fork: !run.head_repository || run.head_repository.full_name !== run.repository.full_name,
    workflow: run.path,
    whole: SUITE_JOBS.every((name) => {
      const suite = jobs.filter((job) => name.test(job.name));
      return suite.length > 0 && suite.every((job) => !NOT_RUN.has(job.conclusion));
    }),
    ciOk: ciOk?.conclusion ?? null,
    finishedAt: ciOk?.completed_at ?? null,
  };
}

// Why this run's result may not be taken over, or null when it may.
export function refusal(candidate, { tree, runId, now = Date.now() }) {
  if (candidate.tree !== tree) return "it tested another tree";
  if (candidate.fork) return "it belongs to a fork";
  if (candidate.workflow !== WORKFLOW) return "it is a run of another workflow";
  if (String(candidate.id) === String(runId)) return "it is this run";
  if (!candidate.whole) return "it did not run every suite itself";
  if (candidate.ciOk !== "success") return `its ci-ok ended as ${candidate.ciOk ?? "not run"}`;
  const finished = Date.parse(candidate.finishedAt ?? "");
  if (!(now - finished <= RECORD_DAYS * 86_400_000)) return `it finished more than ${RECORD_DAYS} days ago`;
  return null;
}

// The run whose result a push to `main` with this tree takes over: { run,
// refused }, where `run` is null when there is none and `refused` says why each
// other candidate does not count.
export function takeOver({ tree, candidates, runId, now = Date.now() }) {
  const refused = [];
  let run = null;
  const newestFirst = [...candidates].sort((a, b) => Date.parse(b.finishedAt ?? "") - Date.parse(a.finishedAt ?? ""));
  for (const candidate of newestFirst) {
    const reason = refusal(candidate, { tree, runId, now });
    if (reason) refused.push({ id: candidate.id, reason });
    else if (!run) run = candidate;
  }
  return { run, refused };
}

const git = (args) => execFileSync("git", args, { encoding: "utf8" }).trim();
const gh = (path) => JSON.parse(execFileSync("gh", ["api", path], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }));
const output = (line) => {
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `${line}\n`);
  else console.log(line);
};

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const [command] = process.argv.slice(2);
  const { REPO, RUN_ID, GITHUB_SHA } = process.env;
  const tree = git(["rev-parse", "HEAD^{tree}"]);
  if (command === "record") {
    mkdirSync("full-pass", { recursive: true });
    writeFileSync("full-pass/record.json", `${JSON.stringify({ tree, sha: GITHUB_SHA ?? null, run: RUN_ID ?? null })}\n`);
    output(`name=${recordName(tree)}`);
    console.log(`Tree ${tree} passed every suite in this run.`);
  } else if (command === "find") {
    let decision = { run: null, refused: [] };
    try {
      const artifacts = gh(`repos/${REPO}/actions/artifacts?name=${recordName(tree)}&per_page=100`).artifacts
        .filter((artifact) => !artifact.expired && artifact.workflow_run?.id)
        .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))
        .slice(0, MAX_CANDIDATES);
      const candidates = artifacts.map((artifact) => readCandidate(
        artifact,
        gh(`repos/${REPO}/actions/runs/${artifact.workflow_run.id}`),
        gh(`repos/${REPO}/actions/runs/${artifact.workflow_run.id}/jobs?filter=latest&per_page=100`).jobs,
      ));
      decision = takeOver({ tree, candidates, runId: RUN_ID });
    } catch (error) {
      console.log(`::warning::The earlier runs of tree ${tree} could not be read (${error.message.split("\n")[0]}); this run tests everything.`);
    }
    for (const { id, reason } of decision.refused) console.log(`Run ${id} is not taken over: ${reason}.`);
    if (decision.run) {
      console.log(`Tree ${tree} passed every suite in run ${decision.run.id}: ${decision.run.url}`);
      output(`run=${JSON.stringify(decision.run)}`);
    } else {
      console.log(`No earlier run passed every suite on tree ${tree}; this run tests everything.`);
    }
  } else {
    console.error("Usage: node scripts/ci-takeover.mjs record|find");
    process.exit(2);
  }
}

// The Release's first step: refuses to go on unless the production database was
// backed up in the last 24 hours. A Release applies migrations to production, and
// a backup is the only way back from a bad one. An age that can't be read refuses
// too, and nothing skips the check.
//
// The age is that of the newest successful run of the "Nightly Flowbase backup"
// workflow in the private ops repo (scheduled or started by hand), counted from
// the run's start: the dump holds nothing saved later than that.
//
// Usage: node scripts/check-backup-age.mjs
// Environment: OPS_ACTIONS_READ_TOKEN, a GitHub token that may read the ops
// repo's Actions runs (docs/development.md, Deploy).
import { pathToFileURL } from "node:url";

export const MAX_AGE_HOURS = 24;
export const RUNS_URL =
  "https://api.github.com/repos/seethesy/flowbase-ops/actions/workflows/backup.yml/runs?branch=main&status=success&per_page=20";
const BACKUP_PAGE = "https://github.com/seethesy/flowbase-ops/actions/workflows/backup.yml";
const REQUEST_TIMEOUT_MS = 15_000;
const HOUR_MS = 3_600_000;

const refuse = (reason) => ({ ok: false, message: `${reason} Nothing was released.` });
const unreadable = (why) =>
  refuse(`Can't tell how old the newest database backup is: ${why}.`);

// "25 hours", "2 hours 5 minutes", "12 minutes". Never rounded up to a whole limit.
export function ageText(ms) {
  const minutes = Math.max(0, Math.floor(ms / 60_000));
  const hours = Math.floor(minutes / 60);
  const part = (count, unit) => `${count} ${unit}${count === 1 ? "" : "s"}`;
  if (!hours) return part(minutes, "minute");
  return minutes % 60 ? `${part(hours, "hour")} ${part(minutes % 60, "minute")}` : part(hours, "hour");
}

// The rule itself: `runs` as GitHub lists them, `now` in milliseconds.
export function judgeBackup(runs, now) {
  const starts = (Array.isArray(runs) ? runs : [])
    .filter((run) => run?.conclusion === "success")
    .map((run) => Date.parse(run.run_started_at))
    .filter((time) => Number.isFinite(time));
  if (!starts.length) return unreadable("the backup workflow has no successful run");
  const age = now - Math.max(...starts);
  if (age > MAX_AGE_HOURS * HOUR_MS)
    return refuse(
      `The newest database backup is ${ageText(age)} old; a Release needs one under ${MAX_AGE_HOURS} hours old. ` +
        `Run the backup (${BACKUP_PAGE}, Run workflow), wait until it is green, then run Release again.`,
    );
  return { ok: true, message: `The newest database backup is ${ageText(age)} old.` };
}

export async function checkBackupAge({ token, now = Date.now(), fetchImpl = fetch } = {}) {
  if (!token) return unreadable("the repository secret OPS_ACTIONS_READ_TOKEN is not set (docs/development.md, Deploy)");
  let response;
  let body;
  try {
    response = await fetchImpl(RUNS_URL, {
      headers: {
        accept: "application/vnd.github+json",
        authorization: `Bearer ${token}`,
        "x-github-api-version": "2022-11-28",
      },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    body = await response.json().catch(() => null);
  } catch (error) {
    return unreadable(`GitHub could not be reached (${error instanceof Error ? error.message : String(error)})`);
  }
  if (!response.ok)
    return unreadable(
      `GitHub answered ${response.status} for the ops repo's backup runs; OPS_ACTIONS_READ_TOKEN may have expired or lack Actions read access`,
    );
  return judgeBackup(body?.workflow_runs, now);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const result = await checkBackupAge({ token: process.env.OPS_ACTIONS_READ_TOKEN });
  if (!result.ok) {
    console.log(`::error::${result.message}`);
    process.exit(1);
  }
  console.log(result.message);
}

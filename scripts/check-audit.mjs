// High and critical npm advisories in production dependencies that are not on
// the committed allowlist (scripts/audit-allowlist.json).
//
// An advisory is news about a package, not about a change, so it stops only
// the change that could have brought the package in:
//   enforce  a pull request that changes package-lock.json, and a run on a
//            developer's machine: fails, and names the package and what to do
//   skip     a pull request that does not change package-lock.json: not checked
//   report   every other CI run (`main`, a Release, a run started by hand):
//            checks, never fails, and says how many advisories are open, in
//            the run's summary and, on `main`, in the notice
//            (scripts/ci-notice.mjs)
// The notice and the summaries are public pages: they give counts and
// severity, never a package. The packages are named in the step's log, as
// plain lines; only a failing pull request gets them as error annotations.
//
//   node scripts/check-audit.mjs             # runs `npm audit --omit=dev --json`
//   node scripts/check-audit.mjs report.json # checks a saved report instead
//   node scripts/check-audit.mjs --report    # report mode, whatever the run
//
// Run it from the repo root. In CI the mode comes from GITHUB_EVENT_NAME and,
// on a pull request, from its files (PR_NUMBER, GITHUB_REPOSITORY, GH_TOKEN).
//
// An allowlist entry covers one advisory (its GHSA id) in one package, says why
// it does not apply to Flowbase, and carries a review date; after that date the
// entry no longer counts: its advisory is open again, and the entry is
// reported as run out.
import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { pullRequestFiles } from "./check-changelog.mjs";

export const ALLOWLIST = "scripts/audit-allowlist.json";
export const LOCKFILE = "package-lock.json";
const BLOCKING = new Set(["high", "critical"]);
const FIELDS = ["id", "package", "path", "reason", "review"];

/** The advisory id from its URL, e.g. GHSA-xxxx-xxxx-xxxx; else npm's numeric source. */
const advisoryId = (via) => via.url?.match(/GHSA-[\w-]+/)?.[0] ?? String(via.source);

/** Every high or critical advisory in an `npm audit --json` (v2) report. */
export function blockingAdvisories(report) {
  const found = [];
  for (const [name, vuln] of Object.entries(report.vulnerabilities ?? {})) {
    for (const via of vuln.via ?? []) {
      if (typeof via === "string" || !BLOCKING.has(via.severity)) continue;
      found.push({ id: advisoryId(via), package: name, severity: via.severity, title: via.title, url: via.url, nodes: vuln.nodes ?? [] });
    }
  }
  return found;
}

/** Throws when an entry lacks a field, so every exception keeps its reason and review date. */
export function validateAllowlist(allowlist) {
  for (const [index, entry] of allowlist.entries()) {
    const missing = FIELDS.filter((field) => typeof entry[field] !== "string" || !entry[field].trim());
    if (missing.length) throw new Error(`audit allowlist entry ${index + 1} is missing ${missing.join(", ")}`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(entry.review)) throw new Error(`audit allowlist entry ${entry.id}: review must be YYYY-MM-DD`);
  }
}

/**
 * Splits the report's high and critical advisories into allowed and blocking.
 * `today` is a YYYY-MM-DD string; an entry whose review date is before it has expired.
 */
export function checkAudit(report, allowlist, today) {
  validateAllowlist(allowlist);
  const result = { blocking: [], allowed: [], expired: [], unused: [] };
  const used = new Set();
  for (const advisory of blockingAdvisories(report)) {
    const index = allowlist.findIndex((entry) => entry.id === advisory.id && entry.package === advisory.package);
    if (index === -1) {
      result.blocking.push(advisory);
      continue;
    }
    used.add(index);
    if (allowlist[index].review < today) {
      result.expired.push({ ...advisory, review: allowlist[index].review });
      result.blocking.push(advisory);
    } else result.allowed.push(advisory);
  }
  result.unused = allowlist.filter((_, index) => !used.has(index));
  return result;
}

// How a run treats what the audit finds. `lockChanged` is whether the pull
// request changes the lock file; null when its files could not be read, which
// is checked like a change.
export function auditMode({ ci, event, lockChanged }) {
  if (!ci) return "enforce";
  if (event !== "pull_request") return "report";
  return lockChanged === false ? "skip" : "enforce";
}

const plural = (count, one, many) => `${count} ${count === 1 ? one : many}`;

// What the public pages may say: counts and severity, never a package.
export function auditState(result) {
  const count = (severity) => result.blocking.filter((advisory) => advisory.severity === severity).length;
  return { answered: true, open: result.blocking.length, critical: count("critical"), high: count("high"), expired: result.expired.length };
}

export function auditText(state) {
  if (!state?.answered) return "The dependency audit got no answer, so nothing is known about open advisories.";
  if (!state.open) return "No high or critical advisory is open in the production dependencies.";
  const severities = [state.critical && `${state.critical} critical`, state.high && `${state.high} high`].filter(Boolean).join(", ");
  const expired = state.expired ? ` ${plural(state.expired, "allowlist entry has run out and spares", "allowlist entries have run out and spare")} nothing any more.` : "";
  return `${plural(state.open, "high or critical advisory is", "high or critical advisories are")} open in the production dependencies (${severities}).${expired}`;
}

/**
 * One audit. `fetchReport` returns the `npm audit --json` report or throws
 * when the advisory service gives no answer. Returns the exit code, the lines
 * for the log, the error annotations, and the state for the public pages
 * (null when nothing was checked).
 */
export function audit({ mode, fetchReport, allowlist, today }) {
  if (mode === "skip")
    return { exitCode: 0, lines: [`npm audit: not checked, because this pull request does not change ${LOCKFILE}.`], annotations: [], state: null };
  let report;
  try {
    report = fetchReport();
    if (report.error) throw new Error(report.error.summary ?? JSON.stringify(report.error));
  } catch (error) {
    const line = `npm audit failed: ${error.message}`;
    if (mode === "enforce") return { exitCode: 1, lines: [line], annotations: [], state: { answered: false } };
    return { exitCode: 0, lines: [line, "Nothing is known about open advisories; what was reported before stays as it is."], annotations: [], state: { answered: false } };
  }
  const result = checkAudit(report, allowlist, today);
  const lines = [
    ...result.allowed.map((advisory) => `allowed  ${advisory.severity} ${advisory.package} ${advisory.id} (allowlisted)`),
    ...result.unused.map((entry) => `notice   allowlist entry ${entry.id} (${entry.package}) no longer matches an advisory; remove it`),
    ...result.expired.map((advisory) => `expired  ${advisory.package} ${advisory.id}: review date ${advisory.review} has passed`),
    ...result.blocking.map((advisory) => `${mode === "enforce" ? "BLOCKING" : "open    "} ${advisory.severity} ${advisory.package} ${advisory.id} ${advisory.title} ${advisory.url ?? ""}`),
  ];
  const todo = `Upgrade, add an override, or allowlist with a reason (docs/development.md, "Dependency audit").`;
  if (!result.blocking.length) lines.push(`npm audit: no high or critical advisories in production dependencies (${result.allowed.length} allowlisted).`);
  else if (mode === "enforce") lines.push("", `${result.blocking.length} high or critical advisory(ies) in production dependencies. ${todo}`);
  else lines.push("", `${result.blocking.length} high or critical advisory(ies) in production dependencies. This run only reports them: a pull request that changes ${LOCKFILE} fails on them. ${todo}`);
  return {
    exitCode: mode === "enforce" && result.blocking.length ? 1 : 0,
    lines,
    annotations: mode === "enforce" ? result.blocking.map((advisory) => `${advisory.severity} advisory ${advisory.id} in ${advisory.package}: ${advisory.title}`) : [],
    state: auditState(result),
  };
}

function runAudit() {
  try {
    return execFileSync("npm", ["audit", "--omit=dev", "--json"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  } catch (error) {
    // npm audit exits 1 when it finds anything; the JSON is still on stdout.
    if (error.stdout) return error.stdout;
    throw error;
  }
}

// Whether the pull request changes the lock file; null when GitHub does not say.
async function lockChanged({ PR_NUMBER, GITHUB_REPOSITORY, GH_TOKEN }) {
  try {
    const files = await pullRequestFiles(GITHUB_REPOSITORY, PR_NUMBER, GH_TOKEN);
    return files.some((file) => file.filename === LOCKFILE);
  } catch (error) {
    console.log(`The pull request's files could not be read (${error.message}); checking as if it changed ${LOCKFILE}.`);
    return null;
  }
}

async function main() {
  const args = process.argv.slice(2);
  const file = args.find((arg) => !arg.startsWith("--"));
  const env = process.env;
  const event = env.GITHUB_EVENT_NAME;
  const mode = args.includes("--report")
    ? "report"
    : auditMode({ ci: Boolean(env.GITHUB_ACTIONS), event, lockChanged: event === "pull_request" && env.GITHUB_ACTIONS ? await lockChanged(env) : null });
  const done = audit({
    mode,
    fetchReport: () => JSON.parse(file ? readFileSync(file, "utf8") : runAudit()),
    allowlist: JSON.parse(readFileSync(ALLOWLIST, "utf8")),
    today: new Date().toISOString().slice(0, 10),
  });
  for (const line of done.lines) console.log(line);
  for (const annotation of done.annotations) if (env.GITHUB_ACTIONS) console.log(`::error title=npm audit::${annotation}`);
  if (mode === "report") {
    const where = env.RUN_URL ? ` The packages are named in the log of the run ${env.RUN_URL}.` : " The packages are named in this step's log.";
    const text = `${auditText(done.state)}${done.state.open ? where : ""}`;
    if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, `### Dependency audit\n\n${text} It is reported here and stops nothing.\n`);
    if (env.GITHUB_OUTPUT) appendFileSync(env.GITHUB_OUTPUT, `audit=${JSON.stringify(done.state)}\n`);
  }
  process.exit(done.exitCode);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) await main();

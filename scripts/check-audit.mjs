// Fail CI when a production dependency has a high or critical npm
// advisory that is not on the committed allowlist (scripts/audit-allowlist.json).
//
//   node scripts/check-audit.mjs            # runs `npm audit --omit=dev --json`
//   node scripts/check-audit.mjs report.json # checks a saved report instead
//
// Run it from the repo root.
//
// An allowlist entry covers one advisory (its GHSA id) in one package, says why
// it does not apply to Flowbase, and carries a review date; after that date the
// entry no longer counts and the check fails until someone reviews it again.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export const ALLOWLIST = "scripts/audit-allowlist.json";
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

function runAudit() {
  try {
    return execFileSync("npm", ["audit", "--omit=dev", "--json"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  } catch (error) {
    // npm audit exits 1 when it finds anything; the JSON is still on stdout.
    if (error.stdout) return error.stdout;
    throw error;
  }
}

function main() {
  const file = process.argv[2];
  const report = JSON.parse(file ? readFileSync(file, "utf8") : runAudit());
  if (report.error) throw new Error(`npm audit failed: ${report.error.summary ?? JSON.stringify(report.error)}`);
  const allowlist = JSON.parse(readFileSync(ALLOWLIST, "utf8"));
  const today = new Date().toISOString().slice(0, 10);
  const result = checkAudit(report, allowlist, today);

  for (const advisory of result.allowed) console.log(`allowed  ${advisory.severity} ${advisory.package} ${advisory.id} (allowlisted)`);
  for (const entry of result.unused) console.log(`notice   allowlist entry ${entry.id} (${entry.package}) no longer matches an advisory; remove it`);
  for (const advisory of result.expired) console.log(`expired  ${advisory.package} ${advisory.id}: review date ${advisory.review} has passed`);
  for (const advisory of result.blocking) {
    console.log(`BLOCKING ${advisory.severity} ${advisory.package} ${advisory.id} ${advisory.title} ${advisory.url ?? ""}`);
    if (process.env.GITHUB_ACTIONS) console.log(`::error title=npm audit::${advisory.severity} advisory ${advisory.id} in ${advisory.package}: ${advisory.title}`);
  }
  if (result.blocking.length) {
    console.log(`\n${result.blocking.length} high or critical advisory(ies) in production dependencies. Upgrade, add an override, or allowlist with a reason (docs/development.md, "Dependency audit").`);
    process.exit(1);
  }
  console.log(`npm audit: no high or critical advisories in production dependencies (${result.allowed.length} allowlisted).`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main();

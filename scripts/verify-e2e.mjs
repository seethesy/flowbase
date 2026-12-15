// `npm run verify:e2e` runs, before a push, the Playwright specs CI's
// affected tier would select for this branch: the smoke specs plus the specs of
// every area the branch changes (scripts/select-e2e.mjs, tests/e2e/areas.json).
// It runs the `desktop` project only; `webkit-offline` (offline.spec.ts) and the
// full suite stay CI-only. When a change makes CI run every spec (a shared
// foundation or a file in no area), the local run keeps to the smoke specs and
// the areas it can map, and says that CI covers the rest.
//
// It needs Postgres at DATABASE_URL (a local test database: the run drops and
// re-creates its schemas). In a Claude Code cloud thread with no DATABASE_URL it
// starts the container's Postgres and creates the CI role and database itself.
// It builds the SPA (`vite build`, no typecheck) only when `dist/` is older than
// the source, and uses a matching Chromium, or the container's own when the
// matching one cannot be downloaded.
//
// CLI: node scripts/verify-e2e.mjs [--base <ref>] [--force] [--list]
//   --list   print the selection and stop
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { createConnection } from "node:net";
import { homedir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { globToRegExp, listSpecs, readMap } from "./select-e2e.mjs";
import { changedFiles, clip, hasPassed, plain, recordPass, run, stateDir } from "./verify.mjs";

const matches = (file, globs) => globs.some((glob) => globToRegExp(glob).test(file));

export const CI_DATABASE_URL = "postgres://flowbase:flowbase@localhost:5432/flowbase_ci";

// The specs to run locally. `broad` lists the changed files that make CI run
// every spec; locally they add nothing beyond the smoke specs.
export function localSelection(changed, map, specs) {
  const relevant = changed.filter((file) => !matches(file, map.skip));
  if (!relevant.length) return { specs: [], broad: [] };
  const chosen = new Set(specs.filter((spec) => matches(spec, map.smoke)));
  const broad = [];
  for (const file of relevant) {
    if (file.endsWith(".spec.ts")) {
      if (specs.includes(file)) chosen.add(file);
      continue;
    }
    const areas = Object.values(map.areas).filter((area) => matches(file, area.paths));
    if (matches(file, map.full) || !areas.length) broad.push(file);
    for (const area of areas) for (const spec of specs) if (matches(spec, area.specs)) chosen.add(spec);
  }
  return { specs: [...chosen].sort(), broad };
}

export const POSTGRES_HELP = [
  "Start a local Postgres for the e2e run, then set DATABASE_URL:",
  "- Mac: `brew services start postgresql@17` (first-time setup: docs/development.md, \"Local Playwright before a push\").",
  "- Claude Code cloud thread: `npm run verify:e2e` starts the container's Postgres itself; if it could not, run",
  "  `pg_ctlcluster $(pg_lsclusters -h | awk 'NR==1{print $1}') main start`.",
  `- Then: export DATABASE_URL=${CI_DATABASE_URL}`,
].join("\n");

const reachable = (url) =>
  new Promise((done) => {
    let host;
    let port;
    try {
      const parsed = new URL(url);
      host = parsed.hostname.replace(/^\[|\]$/g, "");
      port = Number(parsed.port || 5432);
    } catch {
      done(false);
      return;
    }
    const socket = createConnection({ host, port });
    const finish = (ok) => {
      socket.destroy();
      done(ok);
    };
    socket.setTimeout(2000, () => finish(false));
    socket.once("connect", () => finish(true));
    socket.once("error", () => finish(false));
  });

const quiet = (command, args, options = {}) => spawnSync(command, args, { encoding: "utf8", ...options });

// Claude Code cloud containers ship Postgres but do not start it.
function startCloudPostgres(env) {
  if (env.CLAUDE_CODE_REMOTE !== "true") return false;
  const clusters = quiet("pg_lsclusters", ["-h"]);
  if (clusters.status !== 0 || !clusters.stdout.trim()) return false;
  const [version, name] = clusters.stdout.trim().split("\n")[0].split(/\s+/);
  quiet("pg_ctlcluster", [version, name, "start"]);
  const sql = (statement) => quiet("su", ["postgres", "-c", `psql -qAt -c "${statement}"`]);
  sql("DO \\$\\$BEGIN IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'flowbase') THEN CREATE ROLE flowbase LOGIN SUPERUSER PASSWORD 'flowbase'; END IF; END\\$\\$");
  if (!sql("SELECT 1 FROM pg_database WHERE datname = 'flowbase_ci'").stdout.trim()) sql("CREATE DATABASE flowbase_ci OWNER flowbase");
  return true;
}

export async function database(env = process.env) {
  let url = env.DATABASE_URL;
  if (!url && startCloudPostgres(env)) url = CI_DATABASE_URL;
  if (!url) return { ok: false, message: `DATABASE_URL is not set.\n${POSTGRES_HELP}` };
  if (await reachable(url)) return { ok: true, url };
  if (url === CI_DATABASE_URL && startCloudPostgres(env) && (await reachable(url))) return { ok: true, url };
  return { ok: false, message: `Postgres is not reachable at DATABASE_URL (${new URL(url).host}).\n${POSTGRES_HELP}` };
}

// A Chromium Playwright can launch: the one its version expects, installed if
// missing, or (in a cloud container, where downloads are blocked) the
// container's own, passed to playwright.config.ts as PLAYWRIGHT_CHROMIUM_EXECUTABLE.
export function chromium(env = process.env) {
  if (env.PLAYWRIGHT_CHROMIUM_EXECUTABLE) return { ok: true, env: {} };
  const browsers = JSON.parse(readFileSync("node_modules/playwright-core/browsers.json", "utf8")).browsers;
  const revision = browsers.find((browser) => browser.name === "chromium-headless-shell")?.revision;
  const root = env.PLAYWRIGHT_BROWSERS_PATH || (process.platform === "darwin" ? join(homedir(), "Library/Caches/ms-playwright") : join(homedir(), ".cache/ms-playwright"));
  if (revision && existsSync(join(root, `chromium_headless_shell-${revision}`))) return { ok: true, env: {} };
  if (env.CLAUDE_CODE_REMOTE === "true") {
    const own = ["/opt/pw-browsers/chromium", ...(existsSync(root) ? readdirSync(root).filter((name) => /^chromium-\d+$/.test(name)).sort().reverse().map((name) => join(root, name, "chrome-linux64/chrome")) : [])]
      .find((path) => existsSync(path));
    if (own) return { ok: true, env: { PLAYWRIGHT_CHROMIUM_EXECUTABLE: own }, note: `using the container's Chromium (${own}); Playwright expects build ${revision}` };
  }
  const install = quiet("npx", ["playwright", "install", "chromium"], { timeout: 600_000, env: { ...env, PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD: "" }, shell: process.platform === "win32" });
  if (install.status === 0) return { ok: true, env: {}, note: "installed Chromium" };
  return { ok: false, message: `No Chromium for Playwright build ${revision}, and \`npx playwright install chromium\` failed:\n${clip(`${install.stdout}${install.stderr}`, 15)}` };
}

const newest = (path) => {
  if (!existsSync(path)) return 0;
  const stat = statSync(path);
  if (!stat.isDirectory()) return stat.mtimeMs;
  return readdirSync(path).reduce((max, name) => Math.max(max, newest(join(path, name))), stat.mtimeMs);
};
// `dist/` is current when it is newer than everything `vite build` reads.
export function needsBuild() {
  const built = existsSync("dist/index.html") ? statSync("dist/index.html").mtimeMs : 0;
  return ["src", "shared", "public", "index.html", "vite.config.ts", "package-lock.json"].some((path) => newest(path) > built);
}

// Playwright's list reporter ends with each failure in full ("  1) [desktop] › …")
// and a summary; keep that part.
export function failures(output) {
  const all = plain(output).split("\n");
  const first = all.findIndex((text) => /^\s+1\) \[/.test(text));
  return clip((first >= 0 ? all.slice(first) : all).join("\n"), 120);
}

export async function verifyE2e({ base = "origin/main", list = false, out = console.log } = {}) {
  const { files } = changedFiles({ base });
  const map = readMap();
  const { specs, broad } = localSelection(files, map, listSpecs());
  if (!specs.length) {
    out("verify:e2e: no Playwright specs selected (as in CI)");
    return { ok: true, specs };
  }
  out(`verify:e2e: ${specs.length} spec file${specs.length === 1 ? "" : "s"} on desktop`);
  for (const spec of specs) out(`  ${spec}`);
  if (broad.length) out(`CI runs every spec for ${broad.slice(0, 3).join(", ")}${broad.length > 3 ? ` and ${broad.length - 3} more` : ""}; locally only these. The full suite stays CI-only.`);
  if (specs.some((spec) => spec.endsWith("offline.spec.ts"))) out("offline.spec.ts runs in webkit-offline, which stays CI-only.");
  if (list) return { ok: true, specs };

  const db = await database();
  if (!db.ok) {
    out(`✗ Postgres\n${db.message}`);
    return { ok: false, specs, failed: ["Postgres"] };
  }
  const browser = chromium();
  if (!browser.ok) {
    out(`✗ Chromium\n${browser.message}`);
    return { ok: false, specs, failed: ["Chromium"] };
  }
  if (browser.note) out(`- ${browser.note}`);
  const logDir = stateDir();
  const env = { ...process.env, ...browser.env, DATABASE_URL: db.url };
  if (needsBuild()) {
    const build = await run({ name: "vite build", command: "npx", args: ["vite", "build"] }, { logDir, env });
    out(`${build.ok ? "✓" : "✗"} vite build (${build.seconds}s)`);
    if (!build.ok) {
      out(`${clip(build.output, 40)}\n  (full log: ${build.log})`);
      return { ok: false, specs, failed: ["vite build"] };
    }
  }
  const result = await run(
    { name: "playwright desktop", command: "npx", args: ["playwright", "test", "--project=desktop", "--pass-with-no-tests", ...specs] },
    { logDir, env },
  );
  out(`${result.ok ? "✓" : "✗"} Playwright desktop, ${specs.length} spec files (${result.seconds}s)`);
  if (!result.ok) out(`${failures(result.output)}\n  (full log: ${result.log})`);
  return { ok: result.ok, specs, failed: result.ok ? [] : ["Playwright desktop"] };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const args = process.argv.slice(2);
  const at = args.indexOf("--base");
  const list = args.includes("--list");
  if (!list && !args.includes("--force") && hasPassed("e2e")) {
    console.log("verify:e2e: already passed for this commit (--force to run again)");
    process.exit(0);
  }
  try {
    const { ok } = await verifyE2e({ base: at >= 0 ? args[at + 1] : "origin/main", list });
    if (ok && !list) recordPass("e2e");
    process.exit(ok ? 0 : 1);
  } catch (error) {
    console.error(`verify:e2e: ${error.message}`);
    process.exit(1);
  }
}

// Repository index (REPO_MAP.md → docs/repo-index.md): the structural part of
// the repository map, derived from the code so it cannot drift.
//
// - Areas: each area of tests/e2e/areas.json (the area list, which only this
//   index reads) with its folders, the flat files it owns and its test folders.
// - API: every router `worker/app.ts` mounts, with the file that defines it.
// - Pages: every path in `src/app/router.tsx`, with the screen's file (or where
//   it redirects).
// - Flat files no area owns (shared/ and src/services/): they are usually
//   shared by several areas.
//
// The curated part (what each feature is, its docs, shared capabilities) is
// REPO_MAP.md. `--check` also makes sure REPO_MAP.md names every area and links
// every doc in docs/ and docs/features/.
//
// CLI: node scripts/repo-map.mjs           write docs/repo-index.md (npm run repo-map)
//      node scripts/repo-map.mjs --check   fail when it is stale or REPO_MAP.md misses something
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, posix } from "node:path";
import { pathToFileURL } from "node:url";
import { globToRegExp } from "./select-e2e.mjs";

export const INDEX_PATH = "docs/repo-index.md";
export const MAP_PATH = "REPO_MAP.md";
export const AREAS_PATH = "tests/e2e/areas.json";
const SOURCE = /\.(?:tsx?|mjs|css)$/;

const read = (root, path) => readFileSync(join(root, path), "utf8");
const isDir = (root, path) => existsSync(join(root, path)) && statSync(join(root, path)).isDirectory();
const listFiles = (root, dir) =>
  isDir(root, dir) ? readdirSync(join(root, dir), { withFileTypes: true }).filter((e) => e.isFile() && SOURCE.test(e.name)).map((e) => e.name).sort() : [];
const listDirs = (root, dir) =>
  isDir(root, dir) ? readdirSync(join(root, dir), { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort() : [];
const countFiles = (root, dir) => {
  if (!isDir(root, dir)) return 0;
  return readdirSync(join(root, dir), { withFileTypes: true })
    .reduce((sum, entry) => sum + (entry.isDirectory() ? countFiles(root, `${dir}/${entry.name}`) : SOURCE.test(entry.name) ? 1 : 0), 0);
};

// A module path imported from `fromFile`, as a repository path with its extension.
export function resolveImport(fromFile, specifier, exists) {
  const base = posix.normalize(posix.join(posix.dirname(fromFile), specifier));
  for (const candidate of [base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`, `${base}/index.tsx`]) {
    if (/\.[cm]?[jt]sx?$/.test(candidate) && exists(candidate)) return candidate;
  }
  return null;
}

// Local name → module specifier, for `import { a, b as c } from "x"`.
export function namedImports(source) {
  const names = new Map();
  for (const [, list, specifier] of source.matchAll(/import\s*(?:type\s*)?\{([^}]*)\}\s*from\s*"([^"]+)"/g)) {
    for (const part of list.split(",")) {
      const words = part.replace(/^\s*type\s+/, "").trim().split(/\s+as\s+/);
      const local = (words[1] ?? words[0]).trim();
      if (local) names.set(local, specifier);
    }
  }
  return names;
}

// `app.route("/api/x", xRoutes(…))` in worker/app.ts, in mount order.
export function apiMounts(source) {
  return [...source.matchAll(/\bapp\.route\(\s*"([^"]+)",\s*(\w+)\(/g)].map(([, path, factory]) => ({ path, factory }));
}

// `{ path: "/x", element: <Screen /> }` in src/app/router.tsx, in route order.
const WRAPPERS = new Set(["Suspense", "LoadingIndicator", "RouteError", "Navigate"]);
export function pageRoutes(source) {
  const routes = [];
  for (const [, path, element] of source.matchAll(/\{\s*path:\s*"([^"]+)",\s*element:\s*(<[^\n]*)/g)) {
    const redirect = /^<Navigate\b[^>]*\bto="([^"]+)"/.exec(element);
    if (redirect) {
      routes.push({ path, redirect: redirect[1] });
      continue;
    }
    const screen = [...element.matchAll(/<([A-Z]\w*)/g)].map((match) => match[1]).find((name) => !WRAPPERS.has(name));
    routes.push({ path, screen: screen ?? null });
  }
  return routes;
}

// Local name → module specifier for `const X = lazy(() => import("y")…)`.
export function lazyImports(source) {
  const names = new Map();
  for (const [, name, specifier] of source.matchAll(/const\s+(\w+)\s*=\s*lazy\(\s*\(\)\s*=>\s*import\("([^"]+)"\)/g)) names.set(name, specifier);
  return names;
}

// The area list: { <area>: { paths } }, where `paths` are the area's files and
// folders as globs.
export function readAreas(root = ".") {
  return JSON.parse(read(root, AREAS_PATH)).areas;
}

const areaOf = (file, areas) => {
  for (const [name, area] of Object.entries(areas)) {
    if (area.paths.some((glob) => globToRegExp(glob).test(file))) return name;
  }
  return null;
};
// The area a file belongs to, or "core" for app-wide code, or "—".
const CORE = /^(?:src\/app\/|src\/components\/|src\/features\/common\/|worker\/(?:routes|records)\/core\/|worker\/[^/]+\.ts$|shared\/)/;
const areaLabel = (file, areas) => (file ? areaOf(file, areas) ?? (CORE.test(file) ? "core" : "—") : "—");
const code = (text) => `\`${text}\``;
const list = (items) => (items.length ? items.map(code).join(", ") : "none");

export function buildIndex(root = ".") {
  const areas = readAreas(root);
  const exists = (path) => existsSync(join(root, path));
  const problems = [];
  const out = [
    "# Repository index",
    "",
    "Generated by `npm run repo-map` (`scripts/repo-map.mjs`) from `tests/e2e/areas.json`, `worker/app.ts`, `src/app/router.tsx` and the folders. Do not edit it by hand: change the code, then regenerate. `npm run verify` and CI fail when it is stale. Start from [REPO_MAP.md](../REPO_MAP.md); open this file to look something up, not to read it whole.",
    "",
  ];

  // Areas, then the shared core.
  out.push("## Areas", "", "Every area keeps the same folder name in `src/features/`, `worker/routes/`, `worker/records/`, `worker/db/schema/<area>.ts` and the test folders. \"Also owns\" lists the area's files elsewhere (`shared/`, `src/services/`, …) as `tests/e2e/areas.json` maps them. Numbers are file counts.", "");
  const schemaFiles = listFiles(root, "worker/db/schema").filter((name) => name !== "index.ts");
  const folderLine = (dir) => {
    const files = listFiles(root, dir).filter((file) => !file.endsWith(".css")).map((file) => file.replace(/\.(?:tsx?|mjs)$/, ""));
    const subfolders = listDirs(root, dir).map((sub) => `${sub}/`);
    return `- ${code(`${dir}/`)}: ${[...files, ...subfolders].join(", ") || "no files"}`;
  };
  const testLine = (dirs) => {
    const found = dirs.filter((dir) => isDir(root, dir)).map((dir) => `${code(`${dir}/`)} (${countFiles(root, dir)})`);
    return `- Tests: ${found.join(", ") || "none"}`;
  };
  for (const name of Object.keys(areas).sort()) {
    out.push(`### ${name}`, "");
    const folders = [`src/features/${name}`, `worker/routes/${name}`, `worker/records/${name}`].filter((dir) => isDir(root, dir));
    for (const dir of folders) out.push(folderLine(dir));
    if (schemaFiles.includes(`${name}.ts`)) out.push(`- Tables: ${code(`worker/db/schema/${name}.ts`)}`);
    const flat = areas[name].paths.filter((glob) => !folders.some((dir) => glob === `${dir}/**`));
    out.push(`- Also owns: ${list(flat)}`, testLine([`tests/${name}`, `tests/db/${name}`, `tests/e2e/${name}`]), "");
  }
  // Folders inside the area roots that no area owns (e.g. `common`, `core`).
  const coreFolders = ["src/features", "worker/routes", "worker/records"].flatMap((dir) =>
    listDirs(root, dir).filter((sub) => !areas[sub] && areaOf(`${dir}/${sub}/x.ts`, areas) === null).map((sub) => `${dir}/${sub}`));
  out.push("### core (no area)", "", "App-wide code every area uses.", "");
  for (const dir of [...coreFolders, "src/app", "src/components/shared", "src/components/ui"]) if (isDir(root, dir)) out.push(folderLine(dir));
  out.push(`- Also: ${list(["src/app/live-edit/", "src/components/", "worker/*.ts", "worker/db/", "shared/generated/"])}`, testLine(["tests/core", "tests/worker", "tests/e2e/core"]), "");
  const areaSchemas = new Set(Object.keys(areas).map((name) => `${name}.ts`));
  const otherSchemas = schemaFiles.filter((file) => !areaSchemas.has(file));
  out.push(`Table files not named after an area: ${list(otherSchemas.map((file) => `worker/db/schema/${file}`))}. Search \`worker/db/schema/\` for a table's \`pgTable("name"\`.`, "");

  // API mounts.
  const appSource = read(root, "worker/app.ts");
  const appImports = namedImports(appSource);
  out.push("## API", "", "Routers mounted in `worker/app.ts`, in mount order (the first match wins). Each router's endpoints are the `routes.get(\"/…\")`, `routes.post(…)` calls in its file; several routers share `/api/events` and `/api`.", "", "| Mount | Router | File | Area |", "| --- | --- | --- | --- |");
  for (const { path, factory } of apiMounts(appSource)) {
    const specifier = appImports.get(factory);
    const file = specifier ? resolveImport("worker/app.ts", specifier, exists) : null;
    if (!file) problems.push(`worker/app.ts: cannot find the file of ${factory} (mounted at ${path})`);
    out.push(`| ${code(path)} | ${code(factory)} | ${file ? code(file) : "unresolved"} | ${areaLabel(file, areas)} |`);
  }
  out.push("");

  // Pages.
  const routerFile = "src/app/router.tsx";
  const routerSource = read(root, routerFile);
  const screens = new Map([...namedImports(routerSource), ...lazyImports(routerSource)]);
  out.push("## Pages", "", "Paths in `src/app/router.tsx` (hash routes: `/#/leads`), in route order. `:id` is a record id. A screen defined in the router itself shows the router's file.", "", "| Path | Screen | File | Area |", "| --- | --- | --- | --- |");
  for (const route of pageRoutes(routerSource)) {
    if (route.redirect) {
      out.push(`| ${code(route.path)} | redirects to ${code(route.redirect)} | | |`);
      continue;
    }
    const specifier = route.screen ? screens.get(route.screen) : undefined;
    const local = route.screen && new RegExp(`function\\s+${route.screen}\\b`).test(routerSource);
    const file = specifier ? resolveImport(routerFile, specifier, exists) : local ? routerFile : null;
    if (!file) problems.push(`${routerFile}: cannot find the file of ${route.screen ?? "the screen"} (path ${route.path})`);
    out.push(`| ${code(route.path)} | ${route.screen ? code(route.screen) : "—"} | ${file ? code(file) : "unresolved"} | ${areaLabel(file, areas)} |`);
  }
  out.push("");

  // Flat files with no area.
  out.push("## Flat files no area owns", "", "Shared by several areas, or app-wide. A new file that belongs to one area goes into that area's `paths` in `tests/e2e/areas.json`, so that this index lists it under its area.", "");
  for (const dir of ["shared", "src/services"]) {
    const unowned = listFiles(root, dir).map((file) => `${dir}/${file}`).filter((file) => !areaOf(file, areas));
    out.push(`- ${code(`${dir}/`)}: ${list(unowned)}`);
  }
  out.push("");
  return { text: out.join("\n"), problems };
}

// What REPO_MAP.md must name: every area (as `area` in a table row) and every
// doc in docs/ and docs/features/ (as a link).
export function mapProblems(mapText, areaNames, docs) {
  const problems = [];
  const rows = mapText.split("\n").filter((line) => line.startsWith("|"));
  for (const name of areaNames) {
    if (!rows.some((row) => row.includes(`\`${name}\``))) problems.push(`${MAP_PATH} has no Feature index row for the area \`${name}\``);
  }
  const linked = new Set([...mapText.matchAll(/\]\(([^)#]+)(?:#[^)]*)?\)/g)].map((match) => posix.normalize(match[1])));
  for (const doc of docs) {
    if (!linked.has(doc)) problems.push(`${MAP_PATH} does not link ${doc}`);
  }
  return problems;
}

export function listDocs(root = ".") {
  return ["docs", "docs/features"].flatMap((dir) =>
    readdirSync(join(root, dir)).filter((name) => name.endsWith(".md")).sort().map((name) => `${dir}/${name}`));
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const { text, problems } = buildIndex();
  const check = process.argv.includes("--check");
  if (check) {
    const current = existsSync(INDEX_PATH) ? readFileSync(INDEX_PATH, "utf8").replace(/\r\n/g, "\n") : "";
    if (current !== text) problems.push(`${INDEX_PATH} is stale: run \`npm run repo-map\` and commit it`);
    problems.push(...mapProblems(readFileSync(MAP_PATH, "utf8"), Object.keys(readAreas()), listDocs()));
  } else {
    writeFileSync(INDEX_PATH, text);
    console.log(`Wrote ${INDEX_PATH}`);
  }
  if (problems.length) {
    console.error(problems.join("\n"));
    process.exitCode = 1;
  } else if (check) console.log(`${INDEX_PATH} is current and ${MAP_PATH} names every area and doc`);
}
